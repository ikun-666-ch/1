import SwiftUI
import UIKit
import PhotosUI
import ImageIO

@main
struct RiderApp: App {
    @StateObject private var store = RiderStore()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            RiderView(store: store)
                .task { await store.restore() }
                .task(id: phase) {
                    guard phase == .active else { return }
                    while !Task.isCancelled {
                        await store.refresh()
                        do { try await Task.sleep(for: .seconds(15)) } catch { return }
                    }
                }
        }
    }
}

struct RiderView: View {
    @ObservedObject var store: RiderStore
    @State private var username = ""
    @State private var password = ""
    @State private var studentNumber = ""
    @State private var fullName = ""
    @State private var chatOrder: RiderOrder?
    @State private var confirmEndShift = false
    @State private var showHistory = false
    @State private var showWallet = false
    @State private var offerToClaim: RiderOffer?
    @State private var orderFilter: OrderFilter = .available
    @FocusState private var loginFocus: LoginField?
    private enum LoginField { case username, password }
    private enum OrderFilter: String, CaseIterable {
        case available = "可接单"
        case pickup = "待取件"
        case delivery = "配送中"
    }
    @State private var tab: WorkTab = .work
    private enum WorkTab { case work, orders, account }

    private let accent = Color(red: 0.09, green: 0.37, blue: 0.28)
    @Environment(\.openURL) private var openURL

    var body: some View {
        Group {
            if store.screen == .tasks {
                TabView(selection: $tab) {
                    workplace("配送工作台") { workContent }
                        .tabItem { Label("工作台", systemImage: "location.fill") }.tag(WorkTab.work)
                    workplace("配送订单") { orderContent }
                        .tabItem { Label("订单", systemImage: "shippingbox.fill") }.tag(WorkTab.orders)
                    workplace("骑手中心") { accountContent }
                        .task { await store.refreshEarnings() }
                        .tabItem { Label("我的", systemImage: "person.crop.circle") }.tag(WorkTab.account)
                }
            } else if store.screen == .login {
                loginScreen
            } else {
                entrance
            }
        }
        .tint(accent)
        .sheet(item: $store.confirmation) { action in
            RiderStopSheet(action: action, store: store)
        }
        .sheet(isPresented: $showWallet) { RiderWalletSheet(store: store).tint(accent) }
        .sheet(isPresented: $showHistory) { RiderHistorySheet(store: store) }
        .sheet(item: $chatOrder) { order in
            RiderChatSheet(order: order, store: store)
        }
        .alert("确认接单", isPresented: Binding(get: { offerToClaim != nil }, set: { if !$0 { offerToClaim = nil } }), presenting: offerToClaim) { offer in
            Button("取消", role: .cancel) {}
            Button("接单") {
                Task {
                    if await store.claim(offer) {
                        orderFilter = .pickup
                        tab = .work
                    }
                }
            }
        } message: { offer in
            Text("取件：\(offer.pickupName)\n送达：\(offer.deliveryName)")
        }
        .onChange(of: store.screen) { _, screen in
            if screen == .tasks { tab = .work }
            else {
                showWallet = false
                showHistory = false
                chatOrder = nil
            }
        }
    }

    private var loginScreen: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                VStack(alignment: .leading, spacing: 10) {
                    if let path = Bundle.main.path(forResource: "BoarLogo", ofType: "png"),
                       let logo = UIImage(contentsOfFile: path) {
                        Image(uiImage: logo)
                            .resizable().interpolation(.high).scaledToFit().frame(width: 56, height: 56)
                            .accessibilityHidden(true)
                    }
                    Text("野猪代取").font(.largeTitle.weight(.heavy))
                    Text("西安欧亚学院 · 骑手配送").font(.subheadline).foregroundStyle(.white.opacity(0.85))
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(26)
                .foregroundStyle(.white)
                .background(
                    LinearGradient(colors: [accent, Color(red: 0.04, green: 0.21, blue: 0.17)],
                                   startPoint: .topLeading, endPoint: .bottomTrailing),
                    in: RoundedRectangle(cornerRadius: 26)
                )

                VStack(alignment: .leading, spacing: 14) {
                    Text("骑手登录").font(.title2.bold()).accessibilityAddTraits(.isHeader)
                    VStack(alignment: .leading, spacing: 8) {
                        Text("账号").font(.subheadline.weight(.semibold))
                        TextField("输入骑手账号", text: $username)
                            .textContentType(.username).textInputAutocapitalization(.never).autocorrectionDisabled()
                            .focused($loginFocus, equals: .username).submitLabel(.next)
                            .onSubmit { loginFocus = .password }
                            .padding(14).background(Color(uiColor: .systemGroupedBackground), in: RoundedRectangle(cornerRadius: 12))
                    }
                    VStack(alignment: .leading, spacing: 8) {
                        Text("密码").font(.subheadline.weight(.semibold))
                        SecureField("输入登录密码", text: $password)
                            .textContentType(.password).focused($loginFocus, equals: .password).submitLabel(.go)
                            .onSubmit { signIn() }
                            .padding(14).background(Color(uiColor: .systemGroupedBackground), in: RoundedRectangle(cornerRadius: 12))
                    }
                    if !store.error.isEmpty {
                        Label(store.error, systemImage: "exclamationmark.circle").font(.footnote).foregroundStyle(.red)
                    }
                    Button(action: signIn) {
                        Group {
                            if store.busy { ProgressView().tint(.white).accessibilityLabel("正在登录") }
                            else { Text("登录").fontWeight(.semibold) }
                        }.frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .buttonStyle(.borderedProminent)
                    .disabled(!canSignIn)
                }
                .padding(22)
                .background(Color(uiColor: .secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 22))
            }
            .padding(20)
            .frame(maxWidth: 540)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Color(uiColor: .systemGroupedBackground).ignoresSafeArea())
    }

    private var canSignIn: Bool {
        !store.busy && !username.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !password.isEmpty
    }

    private func signIn() {
        guard canSignIn else { return }
        loginFocus = nil
        let credential = password
        password = ""
        Task { await store.signIn(username.trimmingCharacters(in: .whitespacesAndNewlines), credential) }
    }

    private var entrance: some View {
        NavigationStack {
            Form {
                feedback
                switch store.screen {
                case .loading:
                    ProgressView("正在连接野猪代取")
                case .login:
                    EmptyView()
                case .profile:
                    Section("完善骑手资料") {
                        TextField("14 位学号", text: $studentNumber).keyboardType(.numberPad)
                        TextField("完整姓名", text: $fullName).textContentType(.name)
                        Button("保存资料") {
                            Task { await store.completeProfile(number: studentNumber, name: fullName) }
                        }
                        logout
                    }
                case .unavailable:
                    Section("骑手权限") {
                        Text("当前账号还没有骑手权限。")
                        logout
                    }
                case .tasks:
                    EmptyView()
                }
            }
            .disabled(store.busy)
            .navigationTitle("🐗 野猪代取")
        }
    }

    @ViewBuilder
    private var feedback: some View {
        if let issue = store.locationIssue {
            Section {
                Label(issue, systemImage: "location.slash").foregroundStyle(.secondary)
                if store.locationNeedsSettings {
                    Button("打开系统设置") {
                        if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
                    }
                }
            }
        }
        if !store.error.isEmpty {
            Section { Label(store.error, systemImage: "exclamationmark.circle").foregroundStyle(.red) }
        } else if !store.notice.isEmpty {
            Section { Label(store.notice, systemImage: "checkmark.circle").foregroundStyle(accent) }
        }
    }

    private func workplace<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        NavigationStack {
            List {
                feedback
                content()
            }
            .disabled(store.busy)
            .navigationTitle(title)
            .refreshable {
                await store.refresh()
                if tab == .account { await store.refreshEarnings() }
            }
        }
    }

    @ViewBuilder
    private var workContent: some View {
        if let dashboard = store.dashboard {
            Section {
                VStack(alignment: .leading, spacing: 14) {
                    HStack {
                        Label(dashboard.profile.online ? "已开工" : "已收工",
                              systemImage: dashboard.profile.online ? "circle.fill" : "minus.circle.fill")
                            .font(.subheadline.bold())
                            .padding(.horizontal, 12).padding(.vertical, 8)
                            .background(.white.opacity(0.14), in: Capsule())
                        Spacer()
                        Button {
                            if dashboard.profile.online { confirmEndShift = true }
                            else { Task { await store.changeAvailability(online: true) } }
                        } label: {
                            Label(dashboard.profile.online ? "收工" : "开工",
                                  systemImage: dashboard.profile.online ? "pause.fill" : "arrow.up.circle.fill")
                                .font(.headline).padding(.horizontal, 18).frame(minHeight: 44)
                                .foregroundStyle(accent).background(.white, in: Capsule())
                        }
                        .buttonStyle(.plain)
                        .disabled(dashboard.profile.online && dashboard.carriedCount > 0)
                        .opacity(dashboard.profile.online && dashboard.carriedCount > 0 ? 0.55 : 1)
                    }
                    Divider().overlay(.white.opacity(0.3))
                    HStack(spacing: 44) {
                        counter("进行中", number: dashboard.tasks.count)
                        counter("携带包裹", number: dashboard.carriedCount)
                    }
                    if dashboard.profile.online && dashboard.carriedCount > 0 {
                        Text("送达手上的包裹后即可收工。").font(.footnote)
                    }
                }
                .padding(18)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(accent, in: RoundedRectangle(cornerRadius: 20))
                .foregroundStyle(.white)
                .tint(.white)
                .alert("确认收工？", isPresented: $confirmEndShift) {
                    Button("继续开工", role: .cancel) {}
                    Button("收工", role: .destructive) { Task { await store.changeAvailability(online: false) } }
                } message: {
                    Text(dashboard.tasks.isEmpty ? "收工后将停止接单和位置上报。" : "尚未取件的订单将退回可接单列表。")
                }
                .listRowInsets(EdgeInsets())
                .listRowBackground(Color.clear)
            }

            if dashboard.profile.online && dashboard.manualClaim == true {
                Section {
                    Button {
                        orderFilter = .available
                        tab = .orders
                    } label: {
                        Label("查看可接订单", systemImage: "tray")
                    }
                }
            }
            Section("下一站") {
                if let action = store.nextStop {
                    VStack(alignment: .leading, spacing: 9) {
                        Label(action.endpoint == "pickup" ? "驿站取件" : "校园送达", systemImage: "mappin.circle.fill")
                            .font(.subheadline.weight(.semibold)).foregroundStyle(accent)
                        Text(action.destination).font(.title3.bold())
                        if action.endpoint == "pickup",
                           let order = dashboard.tasks.first(where: { $0.id == action.orderID }),
                           let code = order.pickupCode, !code.isEmpty {
                            LabeledContent("取件码", value: code)
                                .font(.subheadline.monospacedDigit()).textSelection(.enabled)
                        }
                    }.padding(.vertical, 6)
                    Button { Task { await store.prepare(action) } } label: {
                        Text(action.title).frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.borderedProminent)
                } else {
                    Label(dashboard.tasks.isEmpty ? "暂无配送任务" : "正在等待路线更新", systemImage: "shippingbox")
                        .foregroundStyle(.secondary)
                }
            }

            if let stops = dashboard.route?.stops, stops.count > 1 {
                Section("后续站点") {
                    ForEach(Array(stops.dropFirst().enumerated()), id: \.offset) { _, stop in
                        if let order = dashboard.tasks.first(where: { $0.id == stop.orderId }) {
                            let isPickup = stop.kind == "pickup"
                            LabeledContent(isPickup ? "取件" : "送达",
                                           value: isPickup ? order.pickupName : order.deliveryName)
                        }
                    }
                }
            }


        }
    }

    private func counter(_ title: String, number: Int) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(number.formatted()).font(.title.bold()).monospacedDigit()
            Text(title).font(.footnote)
        }
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder
    private var orderContent: some View {
        if let dashboard = store.dashboard {
            let manual = dashboard.manualClaim == true
            Section {
                Picker("订单状态", selection: $orderFilter) {
                    if manual { Text(OrderFilter.available.rawValue).tag(OrderFilter.available) }
                    Text(OrderFilter.pickup.rawValue).tag(OrderFilter.pickup)
                    Text(OrderFilter.delivery.rawValue).tag(OrderFilter.delivery)
                }.pickerStyle(.segmented)
            }
            .onChange(of: manual, initial: true) { _, enabled in
                if !enabled && orderFilter == .available { orderFilter = .pickup }
            }
            if manual && orderFilter == .available {
                offers(dashboard)
            } else {
                let active = dashboard.tasks.filter { orderFilter == .delivery ? $0.status != "accepted" : $0.status == "accepted" }
                Section(orderFilter == .delivery ? "配送中" : "待取件") {
                    if active.isEmpty { Text("暂无该状态的订单").foregroundStyle(.secondary) }
                ForEach(active) { order in
                    VStack(alignment: .leading, spacing: 12) {
                        Text(["accepted": "待取件", "picked": "已取件", "delivering": "配送中"][order.status] ?? "处理中")
                            .font(.caption.bold())
                            .padding(.horizontal, 10).padding(.vertical, 4)
                            .background(accent.opacity(0.11), in: Capsule())
                            .foregroundStyle(accent)
                        Label(order.pickupName, systemImage: "shippingbox")
                        Label(order.deliveryName, systemImage: "mappin.circle")
                        if order.status == "accepted", let code = order.pickupCode, !code.isEmpty {
                            LabeledContent("取件码", value: code)
                                .font(.headline.monospacedDigit())
                                .textSelection(.enabled)
                        }
                        if let note = order.note, !note.isEmpty {
                            Label(note, systemImage: "note.text").font(.footnote).foregroundStyle(.secondary)
                        }
                        if store.communicationEnabled {
                            ViewThatFits(in: .horizontal) {
                                HStack { contactButtons(order) }
                                VStack(alignment: .leading) { contactButtons(order) }
                            }
                            .buttonStyle(.bordered)
                        }
                    }
                    .padding(.vertical, 6)
                }
            }
        }
        }
        Section {
            Button { showHistory = true } label: { Label("送达记录与评价", systemImage: "clock.arrow.circlepath") }
        }
    }

    @ViewBuilder
    private func offers(_ dashboard: RiderDashboard) -> some View {
        let offers = dashboard.availableOrders ?? []
        if !dashboard.profile.online {
            Section {
                ContentUnavailableView("上线后查看可接订单", systemImage: "tray")
                Button("前往工作台") { tab = .work }
            }
        } else if dashboard.locationStale == true {
            Section {
                ProgressView("正在等待最新位置，以获取可接订单")
            }
        } else if offers.isEmpty {
            Section { ContentUnavailableView("暂时没有可接订单", systemImage: "tray") }
        } else {
            ForEach(offers) { offer in
                Section {
                    VStack(alignment: .leading, spacing: 12) {
                        HStack {
                            Text("取送距离 \(offer.distanceM.formatted(.number.precision(.fractionLength(0)))) 米")
                                .font(.footnote).foregroundStyle(.secondary)
                            Spacer()
                            VStack(alignment: .trailing, spacing: 2) {
                                Text(offer.amount.formatted(.currency(code: "CNY"))).font(.title3.bold())
                                Text("配送费").font(.caption).foregroundStyle(.secondary)
                            }.foregroundStyle(accent)
                        }
                        Label(offer.pickupName, systemImage: "shippingbox").font(.headline)
                        Label(offer.deliveryName, systemImage: "mappin.circle").font(.headline)
                        Button { offerToClaim = offer } label: {
                            Text("选择接单").fontWeight(.semibold).frame(maxWidth: .infinity, minHeight: 33)
                        }.buttonStyle(.borderedProminent)
                    }.padding(.vertical, 7)
                }
            }
        }
    }

    @ViewBuilder
    private func contactButtons(_ order: RiderOrder) -> some View {
        Button {
            Task {
                if let phone = await store.phone(for: order), let url = URL(string: "tel:" + phone) {
                    openURL(url) { accepted in
                        if !accepted { store.showCallUnavailable() }
                    }
                }
            }
        } label: { Label("呼叫用户", systemImage: "phone") }
        Button { chatOrder = order } label: { Label("订单聊天", systemImage: "bubble.left") }
    }

    @ViewBuilder
    private var accountContent: some View {
        Section("账号") {
            Label(store.rider?.courierName ?? store.rider?.displayName ?? "骑手", systemImage: "person.crop.circle")
                .font(.headline)
            if let verified = store.rider?.phoneVerified {
                LabeledContent("手机号", value: verified ? "已验证" : "待验证")
            }
        }
        if store.walletEnabled {
            Section("配送收入") {
                if let wallet = store.wallet {
                    VStack(alignment: .leading, spacing: 5) {
                        Text("可提现余额").font(.subheadline)
                        Text(riderMoney(wallet.earningsCents)).font(.largeTitle.bold()).monospacedDigit()
                    }.foregroundStyle(accent).padding(.vertical, 6)
                    Button { showWallet = true } label: {
                        Label("提现与记录", systemImage: "wallet.bifold")
                    }
                }
                if !store.walletError.isEmpty {
                    Text(store.walletError).foregroundStyle(.secondary)
                    Button("重新读取") { Task { await store.refreshEarnings() } }
                } else if store.wallet == nil {
                    ProgressView("正在读取配送收入")
                }
            }
        }
        Section {
            logout.disabled(store.dashboard?.profile.online == true)
        }
    }

    private var logout: some View {
        Button("退出登录", role: .destructive) { Task { await store.signOut() } }
    }
}

private struct RiderStopSheet: View {
    let action: RiderStore.StopAction
    @ObservedObject var store: RiderStore
    @Environment(\.dismiss) private var dismiss
    @State private var remaining: Int
    @State private var camera = false
    @State private var photo: UIImage?
    @State private var payload: String?
    @State private var cameraError = ""

    init(action: RiderStore.StopAction, store: RiderStore) {
        self.action = action
        self.store = store
        _remaining = State(initialValue: action.check?.waitSeconds ?? 0)
    }

    private var outsideDelivery: Bool { action.endpoint == "deliver" && (action.check?.waitSeconds ?? 0) > 0 }
    private var submitTitle: String { outsideDelivery ? "继续送达" : action.title }
    private var requiresPhoto: Bool { action.endpoint == "deliver" && store.communicationEnabled }

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            Text(action.title).font(.title2.bold())
            Text(action.destination)
            if outsideDelivery, let check = action.check {
                Label("当前位置距离送达点约 \(Int(check.distanceM)) 米，是否继续送达？", systemImage: "location")
                    .foregroundStyle(.orange)
            } else {
                Text(action.endpoint == "pickup" ? "请核对包裹和取件码。" : "请核对本单交付信息。")
                    .foregroundStyle(.secondary)
                if let check = action.check, check.waitSeconds > 0 {
                    Label("定位距入口约 \(Int(check.distanceM)) 米，已超过 80 米。请核对实际取送情况。", systemImage: "location")
                        .foregroundStyle(.orange)
                }
            }
            if requiresPhoto {
                if let photo {
                    Image(uiImage: photo).resizable().scaledToFit().frame(maxHeight: 180)
                        .accessibilityLabel("待上传的送达照片")
                }
                Button(photo == nil ? "拍摄送达照片" : "重新拍摄") {
                    if UIImagePickerController.isSourceTypeAvailable(.camera) { camera = true }
                    else { cameraError = "相机不可用，请在 iPhone 上允许相机访问后重试。" }
                }.disabled(store.busy)
            }
            if !cameraError.isEmpty { Text(cameraError).foregroundStyle(.red) }
            if !store.error.isEmpty { Text(store.error).foregroundStyle(.red) }
            HStack {
                Button("取消", role: .cancel) { dismiss() }.disabled(store.busy)
                Spacer()
                Button(remaining > 0 ? "\(submitTitle)（\(remaining) 秒）" : submitTitle) {
                    Task { await store.complete(action, photo: payload) }
                }
                .buttonStyle(.borderedProminent)
                .disabled(store.busy || remaining > 0 || (requiresPhoto && payload == nil))
            }
        }
        .padding(24)
        .presentationDetents(requiresPhoto ? [.large] : [.medium])
        .interactiveDismissDisabled(store.busy)
        .fullScreenCover(isPresented: $camera) {
            RiderCamera { image in
                camera = false
                if let image {
                    if let jpeg = riderJPEG(image) {
                        photo = image
                        payload = jpeg
                        cameraError = ""
                    } else { cameraError = "无法处理照片，请重新拍摄。" }
                }
            }.ignoresSafeArea()
        }
        .task {
            guard let deadline = action.readyAt else { return }
            while !Task.isCancelled {
                let difference = ContinuousClock.now.duration(to: deadline).components
                let seconds = difference.seconds + (difference.attoseconds > 0 ? 1 : 0)
                remaining = max(0, Int(seconds))
                if remaining == 0 { return }
                do { try await Task.sleep(for: .milliseconds(100)) } catch { return }
            }
        }
    }
}

private struct RiderCamera: UIViewControllerRepresentable {
    let onFinish: (UIImage?) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(onFinish: onFinish) }

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_ picker: UIImagePickerController, context: Context) {}

    final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        let onFinish: (UIImage?) -> Void
        init(onFinish: @escaping (UIImage?) -> Void) { self.onFinish = onFinish }
        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { onFinish(nil) }
        func imagePickerController(_ picker: UIImagePickerController,
                                   didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            onFinish(info[.originalImage] as? UIImage)
        }
    }
}

private func riderJPEG(_ image: UIImage) -> String? {
    let longest = max(image.size.width, image.size.height)
    guard longest > 0 else { return nil }
    let scale = min(1, 1280 / longest)
    let size = CGSize(width: max(1, (image.size.width * scale).rounded()), height: max(1, (image.size.height * scale).rounded()))
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    format.opaque = true
    let resized = UIGraphicsImageRenderer(size: size, format: format).image { context in
        UIColor.white.setFill()
        context.fill(CGRect(origin: .zero, size: size))
        image.draw(in: CGRect(origin: .zero, size: size))
    }
    for quality in [0.82, 0.65, 0.5] {
        if let data = resized.jpegData(compressionQuality: quality), data.count <= 500_000 {
            return "data:image/jpeg;base64," + data.base64EncodedString()
        }
    }
    return nil
}

private struct RiderChatSheet: View {
    let order: RiderOrder
    @ObservedObject var store: RiderStore
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var phase
    @State private var messages: [Int64: OrderMessage] = [:]
    @State private var hasOlder = false
    @State private var canSend = false
    @State private var loaded = false
    @State private var loading = false
    @State private var sending = false
    @State private var text = ""
    @State private var failure = ""
    @State private var draft: (text: String, key: String)?

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                HStack(spacing: 12) {
                    Image(systemName: "shippingbox.fill")
                        .foregroundStyle(.tint).font(.title3)
                    VStack(alignment: .leading, spacing: 4) {
                        Text(order.deliveryName).font(.headline)
                        Text("送达地点").font(.caption).foregroundStyle(.secondary)
                    }
                    Spacer()
                }
                .padding()
                .background(.regularMaterial)
                if !failure.isEmpty { Text(failure).foregroundStyle(.red).padding(.horizontal) }
                ScrollViewReader { scroll in
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 12) {
                            if hasOlder {
                                Button("加载更早消息") {
                                    if let first = messages.keys.min() { Task { await load(before: first) } }
                                }.disabled(loading)
                            }
                            if messages.isEmpty {
                                if !loaded && failure.isEmpty {
                                    ProgressView("正在读取聊天")
                                } else if failure.isEmpty {
                                    ContentUnavailableView("还没有消息", systemImage: "bubble.left.and.bubble.right")
                                }
                            }
                            ForEach(messages.values.sorted { $0.id < $1.id }) { entry in
                                VStack(alignment: .leading, spacing: 4) {
                                    HStack {
                                        Text(entry.mine ? store.rider?.courierName ?? "我" : "用户")
                                        if let sentAt = entry.createdAt {
                                            Text(Date(timeIntervalSince1970: sentAt), format: .dateTime.hour().minute())
                                        }
                                    }.font(.caption2).foregroundStyle(.secondary)
                                    Text(entry.message).textSelection(.enabled)
                                }
                                .padding(10)
                                .background(entry.mine ? Color.green.opacity(0.13) : Color.secondary.opacity(0.1))
                                .clipShape(RoundedRectangle(cornerRadius: 10))
                                .frame(maxWidth: .infinity, alignment: entry.mine ? .trailing : .leading)
                                .id(entry.id)
                            }
                        }.padding()
                    }
                    .onChange(of: messages.keys.max()) { id in
                        if let id { withAnimation { scroll.scrollTo(id, anchor: .bottom) } }
                    }
                }
                if canSend {
                    HStack {
                        TextField("输入消息", text: $text, axis: .vertical).lineLimit(1...4)
                            .padding(10)
                            .background(.background, in: RoundedRectangle(cornerRadius: 12))
                        Button("发送") { Task { await send() } }
                            .buttonStyle(.borderedProminent)
                            .disabled(sending || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || text.utf16.count > 500)
                    }.padding()
                     .background(.regularMaterial)
                } else if loaded && failure.isEmpty {
                    Text("当前仅可查看聊天记录").font(.footnote).foregroundStyle(.secondary).padding()
                }
            }
            .background(Color(uiColor: .systemGroupedBackground))
            .navigationTitle("订单聊天")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("关闭") { dismiss() } } }
        }
        .task(id: phase) {
            guard phase == .active else { return }
            while !Task.isCancelled {
                if !sending { await load() }
                do { try await Task.sleep(for: .seconds(5)) } catch { return }
            }
        }
    }

    private func load(before: Int64? = nil) async {
        guard !loading else { return }
        loading = true
        defer { loading = false }
        do {
            let page = try await store.messages(for: order.id, before: before)
            guard !Task.isCancelled else { return }
            if before != nil || messages.isEmpty { hasOlder = page.hasOlder }
            for item in page.items { messages[item.id] = item }
            loaded = true
            canSend = page.canSend
        } catch {
            if Task.isCancelled { return }
            if let service = error as? ServiceError, service.status == 401 || service.status == 404 {
                messages.removeAll()
                hasOlder = false
                canSend = false
            }
            failure = error.localizedDescription
        }
    }

    private func send() async {
        let message = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !sending, !message.isEmpty, message.utf16.count <= 500 else { return }
        if draft?.text != message { draft = (message, UUID().uuidString) }
        guard let draft else { return }
        sending = true
        failure = ""
        defer { sending = false }
        do {
            try await store.sendMessage(for: order.id, text: message, key: draft.key)
            if text.trimmingCharacters(in: .whitespacesAndNewlines) == message { text = "" }
            self.draft = nil
            await load()
        } catch { failure = error.localizedDescription }
    }
}

private struct RiderHistorySheet: View {
    @ObservedObject var store: RiderStore
    @Environment(\.dismiss) private var dismiss
    @State private var filter = "all"
    @State private var orders: [RiderOrder] = []
    @State private var offset = 0
    @State private var hasMore = false
    @State private var loading = false
    @State private var failure = ""

    var body: some View {
        NavigationStack {
            List {
                Picker("订单状态", selection: $filter) {
                    Text("全部").tag("all")
                    Text("待收货").tag("delivered")
                    Text("已完成").tag("completed")
                }.pickerStyle(.segmented).disabled(loading)
                if !failure.isEmpty { Text(failure).foregroundStyle(.red) }
                if orders.isEmpty && !loading && failure.isEmpty { Text("暂无该状态的订单") }
                ForEach(orders) { order in
                    NavigationLink {
                        RiderReviewView(order: order, store: store)
                    } label: {
                        VStack(alignment: .leading, spacing: 6) {
                            Text(order.deliveryName).font(.headline)
                            Text(order.pickupName).font(.subheadline).foregroundStyle(.secondary)
                            HStack {
                                Text(order.status == "delivered" ? "待用户收货" : order.reviewed == true ? "已评价" : "可评价")
                                Spacer()
                                if let deliveredAt = order.deliveredAt {
                                    Text(Date(timeIntervalSince1970: deliveredAt), format: .dateTime.month().day().hour().minute())
                                }
                            }.font(.caption).foregroundStyle(.secondary)
                        }.padding(.vertical, 3)
                    }
                }
                if loading { ProgressView() }
                if hasMore { Button("加载更多") { Task { await load() } }.disabled(loading) }
            }
            .navigationTitle("送达记录")
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("关闭") { dismiss() } } }
            .refreshable { await load(reset: true) }
        }
        .task(id: filter) { await load(reset: true) }
    }

    private func load(reset: Bool = false) async {
        guard !loading else { return }
        loading = true
        defer { loading = false }
        do {
            let start = reset ? 0 : offset
            if reset { orders = []; hasMore = false }
            let page = try await store.orderHistory(status: filter, offset: start)
            try Task.checkCancellation()
            let known = Set(orders.map(\.id))
            orders = reset ? page.items : orders + page.items.filter { !known.contains($0.id) }
            offset = start + page.items.count
            hasMore = !page.items.isEmpty && offset < page.total
            failure = ""
        } catch is CancellationError { return }
        catch { failure = error.localizedDescription }
    }
}

private struct RiderReviewView: View {
    let order: RiderOrder
    @ObservedObject var store: RiderStore
    @State private var review: RiderReviewState?
    @State private var score = 5
    @State private var comment = ""
    @State private var sending = false
    @State private var failure = ""

    var body: some View {
        Form {
            if !failure.isEmpty { Text(failure).foregroundStyle(.red) }
            if let review {
                if !review.reviews.isEmpty {
                    Section("双方评价") {
                        ForEach(review.reviews) { item in
                            VStack(alignment: .leading) {
                                Text((item.reviewerId == review.courierId ? "我的评价" : "用户评价") + " · " + String(item.score) + " / 5")
                                Text(item.comment.isEmpty ? "无文字评价" : item.comment).foregroundStyle(.secondary)
                            }
                        }
                    }
                } else if review.reviewed == true {
                    Text("评价已提交，等用户提交后即可查看双方评价。")
                } else if review.canReview == true {
                    Section {
                        Text("双方都提交后，才会显示评分和留言。")
                        Picker("评分", selection: $score) {
                            ForEach(1...5, id: \.self) { value in Text("\(value) 分").tag(value) }
                        }.pickerStyle(.segmented)
                        TextField("评价留言（选填）", text: $comment, axis: .vertical).lineLimit(2...5)
                        Button("提交评价") { Task { await submit() } }.disabled(sending || comment.utf16.count > 500)
                    }
                }
            } else if failure.isEmpty { ProgressView() }
        }
        .navigationTitle("订单评价")
        .task { await load() }
        .refreshable { await load() }
    }

    private func load() async {
        do { review = try await store.reviewState(for: order.id); failure = "" }
        catch { failure = error.localizedDescription }
    }

    private func submit() async {
        guard !sending else { return }
        sending = true
        defer { sending = false }
        do {
            try await store.submitReview(for: order.id, score: score, comment: comment.trimmingCharacters(in: .whitespacesAndNewlines))
            await load()
        } catch {
            let message = error.localizedDescription
            await load()
            if review?.reviewed != true { failure = message }
        }
    }
}

private func riderMoney(_ cents: Int) -> String {
    (Decimal(cents) / 100).formatted(.currency(code: "CNY").locale(Locale(identifier: "zh_CN")))
}

private struct RiderWalletSheet: View {
    @ObservedObject var store: RiderStore
    @Environment(\.dismiss) private var dismiss
    @State private var amount = ""
    @State private var photo: PhotosPickerItem?
    @State private var qr: Data?
    @State private var loadingPhoto = false
    @State private var sending = false
    @State private var failure = ""
    @State private var success = false

    private var cents: Int? {
        let value = amount.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: ",", with: ".")
        guard value.range(of: #"^[0-9]{1,5}(\.[0-9]{1,2})?$"#, options: .regularExpression) != nil,
              let decimal = Decimal(string: value, locale: Locale(identifier: "en_US_POSIX")),
              decimal > 0 else { return nil }
        return NSDecimalNumber(decimal: decimal * 100).intValue
    }

    var body: some View {
        NavigationStack {
            Form {
                if let wallet = store.wallet {
                    Section("可提现余额") {
                        Text(riderMoney(wallet.earningsCents)).font(.largeTitle.bold()).monospacedDigit()
                    }
                    if wallet.canWithdraw {
                        Section {
                            TextField("提现金额（元）", text: $amount).keyboardType(.decimalPad)
                            PhotosPicker(selection: $photo, matching: .images) {
                                Label(qr == nil ? "选择收款二维码" : "更换收款二维码", systemImage: "qrcode")
                            }
                            if loadingPhoto { ProgressView("正在读取收款码") }
                            if let qr, let image = UIImage(data: qr) {
                                Image(uiImage: image).resizable().scaledToFit().frame(maxHeight: 150)
                                    .accessibilityLabel("待提交的收款二维码")
                            }
                            Button("提交提现申请") { Task { await submit() } }
                                .disabled(cents == nil || qr == nil || loadingPhoto || sending)
                        } header: {
                            Text("申请提现")
                        } footer: {
                            Text("提交后由管理员审核并打款，请确认收款码可正常使用。")
                        }.disabled(sending)
                    }
                    Section("提现记录") {
                        let withdrawals = wallet.requests.filter { $0.kind == "withdrawal" }
                        if withdrawals.isEmpty { Text("暂无提现记录").foregroundStyle(.secondary) }
                        ForEach(withdrawals) { request in
                            VStack(alignment: .leading, spacing: 5) {
                                LabeledContent(riderMoney(request.amountCents), value: statusLabel(request.status))
                                Text(Date(timeIntervalSince1970: request.requestedAt), format: .dateTime.year().month().day().hour().minute())
                                    .font(.caption).foregroundStyle(.secondary)
                                if let note = request.note, !note.isEmpty {
                                    Text(note).font(.footnote).foregroundStyle(.secondary)
                                }
                            }
                        }
                    }
                }
                if sending { ProgressView("正在提交提现申请") }
                if success { Label("提现申请已提交", systemImage: "checkmark.circle").foregroundStyle(.green) }
                if !failure.isEmpty { Text(failure).foregroundStyle(.red) }
                if !store.walletError.isEmpty {
                    Text(store.walletError).foregroundStyle(.secondary)
                    Button("重新读取") { Task { await store.refreshEarnings() } }
                }
            }
            .navigationTitle("骑手钱包")
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("关闭") { dismiss() }.disabled(sending) } }
            .refreshable { await store.refreshEarnings() }
            .interactiveDismissDisabled(sending)
        }
        .task(id: photo) { await loadPhoto(photo) }
    }

    private func statusLabel(_ status: String) -> String {
        switch status {
        case "pending": return "待审核"
        case "processing": return "待打款"
        case "completed": return "已打款"
        case "rejected": return "已驳回"
        default: return "状态更新中"
        }
    }

    private func loadPhoto(_ selection: PhotosPickerItem?) async {
        guard let selection else { return }
        loadingPhoto = true
        failure = ""
        qr = nil
        defer { if !Task.isCancelled { loadingPhoto = false } }
        do {
            guard let data = try await selection.loadTransferable(type: Data.self),
                  data.count <= 200_000,
                  let image = CGImageSourceCreateWithData(data as CFData, nil),
                  let format = CGImageSourceGetType(image) as String?,
                  ["public.png", "public.jpeg"].contains(format),
                  let properties = CGImageSourceCopyPropertiesAtIndex(image, 0, nil) as? [CFString: Any],
                  let width = properties[kCGImagePropertyPixelWidth] as? Int,
                  let height = properties[kCGImagePropertyPixelHeight] as? Int,
                  (80...1400).contains(width), (80...1400).contains(height) else {
                throw ServiceError(status: 422, message: "请选择 200 KB 以内、边长 80–1400 像素的 PNG 或 JPG 收款码")
            }
            try Task.checkCancellation()
            qr = data
        } catch is CancellationError { return }
        catch { if !Task.isCancelled { failure = error.localizedDescription } }
    }

    private func submit() async {
        guard !sending, let amount = cents, let qr else { return }
        sending = true
        failure = ""
        success = false
        defer { sending = false }
        do {
            try await store.requestWithdrawal(amount: amount, image: qr)
            self.amount = ""
            photo = nil
            self.qr = nil
            success = true
            await store.refreshEarnings()
        } catch { failure = error.localizedDescription }
    }
}
