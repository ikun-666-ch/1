import CoreLocation
import CryptoKit
import SwiftUI
import UIKit

@MainActor
final class RiderStore: ObservableObject {
    enum Screen { case loading, login, profile, unavailable, tasks }
    struct StopAction: Identifiable {
        let orderID: String
        let endpoint: String
        let title: String
        let destination: String
        var check: RiderStopCheck?
        var readyAt: ContinuousClock.Instant?
        var id: String { orderID + endpoint }
    }

    @Published private(set) var screen: Screen = .loading
    @Published private(set) var rider: Rider?
    @Published private(set) var dashboard: RiderDashboard?
    @Published private(set) var busy = false
    @Published private(set) var error = ""
    @Published private(set) var notice = ""
    @Published private(set) var communicationEnabled = false
    @Published private(set) var walletEnabled = false
    @Published private(set) var wallet: RiderWallet?
    @Published private(set) var walletError = ""
    @Published private(set) var locationIssue: String?
    var locationNeedsSettings: Bool { location.needsSettings }
    @Published var confirmation: StopAction?

    private let api = RiderAPI()
    private let location = RiderLocation()
    private var lastUploadAttempt = Date.distantPast
    private var backgroundUpload: Task<Void, Never>?

    init() {
        location.onObservation = { [weak self] sample in self?.handleObservation(sample) }
        location.onError = { [weak self] message in if self?.locationIssue != message { self?.locationIssue = message } }
    }

    var nextStop: StopAction? {
        guard let stop = dashboard?.route?.stops.first,
              let order = dashboard?.tasks.first(where: { $0.id == stop.orderId }) else { return nil }
        switch (stop.kind, order.status) {
        case ("pickup", "accepted"):
            return StopAction(orderID: order.id, endpoint: "pickup", title: "确认取件", destination: order.pickupName)
        case ("delivery", "picked"):
            return StopAction(orderID: order.id, endpoint: "start-delivery", title: "开始配送", destination: order.deliveryName)
        case ("delivery", "delivering"):
            return StopAction(orderID: order.id, endpoint: "deliver", title: "确认送达", destination: order.deliveryName)
        default: return nil
        }
    }

    func restore() async {
        guard screen == .loading else { return }
        if await api.hasSession() { await perform { try await self.loadAccount() } }
        else { screen = .login }
        if screen == .loading { screen = .login }
    }

    func signIn(_ username: String, _ password: String) async {
        await perform {
            try await api.signIn(username: username, password: password)
            try await loadAccount()
        }
    }

    func signOut() async {
        guard dashboard?.profile.online != true else { error = "请先下线，再退出登录"; return }
        await perform {
            stopTracking()
            defer { clearView() }
            try await api.signOut()
        }
    }

    func completeProfile(number: String, name: String) async {
        await perform {
            let trimmedName = name.trimmingCharacters(in: .whitespacesAndNewlines)
            guard number.range(of: "^[0-9]{14}$", options: .regularExpression) != nil, !trimmedName.isEmpty else {
                throw ServiceError(status: 0, message: "请输入 14 位学号和完整姓名")
            }
            try await api.send("/api/profile/student-number", method: "PUT",
                               body: ["student_number": number, "full_name": trimmedName])
            try await loadAccount()
        }
    }

    func refresh() async {
        guard screen == .tasks, !busy else { return }
        do { try await readDashboard() }
        catch is CancellationError { return }
        catch { display(error) }
    }

    func changeAvailability(online: Bool) async {
        await perform {
            guard dashboard?.profile.online != online else { return }
            if online { try await sampleAndUpload() }
            else if let backgroundUpload { await backgroundUpload.value }
            do { try await api.send("/api/couriers/me/availability", body: ["online": online]) }
            catch {
                try? await readDashboard()
                throw error
            }
            try await readDashboard()
        }
    }

    func claim(_ offer: RiderOffer) async -> Bool {
        var accepted = false
        await perform {
            do {
                try await api.send("/api/couriers/me/offers/" + offer.id + "/claim")
            } catch let conflict as ServiceError where conflict.status == 409 {
                try? await readDashboard()
                throw conflict
            }
            accepted = true
            notice = "接单成功"
            try await readDashboard()
        }
        return accepted
    }

    func prepare(_ action: StopAction) async {
        if action.endpoint == "start-delivery" { confirmation = action; return }
        await perform {
            try await sampleAndUpload()
            try await readDashboard()
            guard var current = nextStop, current.id == action.id else {
                throw ServiceError(status: 409, message: "任务已更新，请核对最新任务")
            }
            let check: RiderStopCheck = try await api.get("/api/orders/" + action.orderID + "/" + action.endpoint + "/check", method: "POST")
            current.check = check
            current.readyAt = ContinuousClock.now.advanced(by: .seconds(check.waitSeconds))
            confirmation = current
        }
    }

    func complete(_ action: StopAction, photo: String?) async {
        await perform {
            if let readyAt = action.readyAt, ContinuousClock.now < readyAt {
                throw ServiceError(status: 409, message: "请等待倒计时结束")
            }
            try await readDashboard()
            guard nextStop?.id == action.id else {
                throw ServiceError(status: 409, message: "任务已更新，请核对最新任务")
            }
            var body: [String: any Sendable] = [:]
            if (action.check?.waitSeconds ?? 0) > 0 { body["confirm_outside_radius"] = true }
            if let photo { body["delivery_photo"] = photo }
            try await api.send("/api/orders/" + action.orderID + "/" + action.endpoint, body: body.isEmpty ? nil : body)
            try await readDashboard()
            confirmation = nil
            notice = action.title + "成功"
        }
    }

    func phone(for order: RiderOrder) async -> String? {
        var number: String?
        await perform {
            let contact: OrderPhone = try await api.get("/api/orders/" + order.id + "/contact")
            guard contact.phone.range(of: "^1[3-9][0-9]{9}$", options: .regularExpression) != nil else {
                throw ServiceError(status: 0, message: "用户手机号不可用")
            }
            number = contact.phone
        }
        return number
    }

    func refreshEarnings() async {
        guard screen == .tasks, walletEnabled else { return }
        walletError = ""
        do {
            let balance: RiderWallet = try await api.get("/api/wallet")
            if !Task.isCancelled, screen == .tasks { wallet = balance }
        } catch is CancellationError {
            return
        } catch let failure as ServiceError where failure.status == 401 {
            display(failure)
        } catch {
            if !Task.isCancelled, screen == .tasks { walletError = error.localizedDescription }
        }
    }

    func showCallUnavailable() { error = "此设备无法拨打电话" }

    func messages(for id: String, before: Int64? = nil) async throws -> OrderMessagePage {
        try await api.get("/api/orders/" + id + "/messages" + (before.map { "?before=" + String($0) } ?? ""))
    }

    func sendMessage(for id: String, text: String, key: String) async throws {
        try await api.send("/api/orders/" + id + "/messages", body: ["message": text, "request_key": key])
    }

    func requestWithdrawal(amount: Int, image: Data) async throws {
        guard let rider, let wallet, wallet.canWithdraw else {
            throw ServiceError(status: 403, message: "当前账号无法申请提现")
        }
        let digest = SHA256.hash(data: image).map { String(format: "%02x", $0) }.joined()
        let storageKey = "rider.withdrawal.\(rider.id).\(amount).\(digest)"
        let defaults = UserDefaults.standard
        let previousKey = defaults.string(forKey: storageKey)
        guard previousKey != nil || amount <= wallet.earningsCents else {
            throw ServiceError(status: 422, message: "提现金额超过可提现余额")
        }
        let key = previousKey ?? UUID().uuidString
        defaults.set(key, forKey: storageKey)
        let mime = image.starts(with: [137, 80, 78, 71]) ? "png" : "jpeg"
        let qr = "data:image/\(mime);base64," + image.base64EncodedString()
        try await api.send("/api/wallet/withdrawals", body: ["amount_cents": amount, "qr_image": qr], key: key)
        defaults.removeObject(forKey: storageKey)
    }

    func orderHistory(status: String, offset: Int) async throws -> RiderHistory {
        try await api.get("/api/couriers/me/history?status=" + status + "&limit=20&offset=" + String(offset))
    }

    func reviewState(for id: String) async throws -> RiderReviewState {
        try await api.get("/api/orders/" + id)
    }

    func submitReview(for id: String, score: Int, comment: String) async throws {
        try await api.send("/api/orders/" + id + "/reviews", body: ["score": score, "comment": comment])
    }

    private func loadAccount() async throws {
        let health: Health = try await api.get("/health", authenticated: false)
        let me: Rider = try await api.get("/api/me")
        self.rider = me
        communicationEnabled = health.orderCommunicationRequired == true
        walletEnabled = health.walletEnabled == true
        if health.studentVerificationRequired, me.courierAccount, !me.courierProfileComplete {
            screen = .profile
        } else if me.roles.contains("courier") {
            try await readDashboard()
            screen = .tasks
            location.startTracking()
        } else {
            screen = .unavailable
        }
    }

    private func readDashboard() async throws {
        let next: RiderDashboard = try await api.get("/api/couriers/me/dashboard")
        guard !Task.isCancelled else { return }
        dashboard = next

    }

    private func stopTracking() {
        location.stopTracking()
        locationIssue = nil
        lastUploadAttempt = .distantPast
        backgroundUpload?.cancel()
    }

    private func sampleAndUpload() async throws {
        if let backgroundUpload { await backgroundUpload.value }
        let sample = try await location.locate()
        try await upload(sample)
    }

    private func upload(_ sample: CLLocation, requireOnline: Bool = false) async throws {
        lastUploadAttempt = Date()
        let snapshot: RiderDashboard = try await api.get("/api/couriers/me/dashboard")
        try Task.checkCancellation()
        if requireOnline && !snapshot.profile.online { return }
        guard sample.timestamp.timeIntervalSinceNow >= -30, snapshot.profile.locationSequence < Int.max else {
            throw ServiceError(status: 409, message: "位置已过期，请重新定位")
        }
        let payload: [String: any Sendable] = [
            "longitude": sample.coordinate.longitude,
            "latitude": sample.coordinate.latitude,
            "sequence": snapshot.profile.locationSequence + 1
        ]
        try await api.send("/api/couriers/me/location", body: payload)
    }

    private func handleObservation(_ sample: CLLocation) {
        guard screen == .tasks, !busy, dashboard?.profile.online == true,
              backgroundUpload == nil, Date().timeIntervalSince(lastUploadAttempt) >= 20 else { return }
        let identifier = UIApplication.shared.beginBackgroundTask(withName: "Send rider location") { [weak self] in
            Task { @MainActor in self?.backgroundUpload?.cancel() }
        }
        backgroundUpload = Task { @MainActor [weak self] in
            defer {
                self?.backgroundUpload = nil
                if identifier != .invalid { UIApplication.shared.endBackgroundTask(identifier) }
            }
            guard let self else { return }
            do {
                try await upload(sample, requireOnline: true)
                try await readDashboard()

            } catch is CancellationError { return }
            catch { display(error) }
        }
    }

    private func perform(_ work: () async throws -> Void) async {
        guard !busy else { return }
        busy = true
        error = ""
        notice = ""
        defer { busy = false }
        do { try await work() }
        catch { display(error) }
    }

    private func display(_ failure: Error) {
        if let failure = failure as? ServiceError, failure.status == 401, screen != .login { clearView() }
        error = failure.localizedDescription
    }

    private func clearView() {
        stopTracking()
        dashboard = nil
        rider = nil
        wallet = nil
        walletError = ""
        walletEnabled = false
        confirmation = nil
        screen = .login
    }
}
