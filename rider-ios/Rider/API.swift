import Foundation
import Security

struct ServiceError: LocalizedError {
    let status: Int
    let message: String
    var errorDescription: String? { message }
}

actor RiderAPI {
    private let origin = URL(string: "https://eurasia.help")!
    private let session: URLSession
    private var token: String?

    init() {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 15
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        session = URLSession(configuration: configuration)
        token = RiderKeychain.read()
    }

    func hasSession() -> Bool { token != nil }

    func signIn(username: String, password: String) async throws {
        struct Session: Decodable { let accessToken: String }
        let credentials = ["username": username, "password": password]
        let result: Session = try await get("/api/auth/login", method: "POST", body: credentials, authenticated: false)
        try RiderKeychain.write(result.accessToken)
        token = result.accessToken
    }

    func signOut() async throws {
        defer { clearSession() }
        try await send("/api/auth/logout", method: "POST")
    }

    func get<Value: Decodable>(
        _ path: String, method: String = "GET", body: [String: any Sendable]? = nil, authenticated: Bool = true
    ) async throws -> Value {
        let data = try await request(path, method: method, body: body, authenticated: authenticated)
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return try decoder.decode(Value.self, from: data)
    }

    func send(_ path: String, method: String = "POST", body: [String: any Sendable]? = nil, key: String? = nil) async throws {
        _ = try await request(path, method: method, body: body, authenticated: true, key: key)
    }

    private func clearSession() {
        token = nil
        RiderKeychain.remove()
    }

    private func request(
        _ path: String, method: String, body: [String: any Sendable]?, authenticated: Bool, key: String? = nil
    ) async throws -> Data {
        guard path == "/health" || path.hasPrefix("/api/"),
              let url = URL(string: path, relativeTo: origin) else {
            throw ServiceError(status: 0, message: "接口地址无效")
        }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        let credential = authenticated ? token : nil
        if let credential { request.setValue("Bearer " + credential, forHTTPHeaderField: "Authorization") }
        if let key { request.setValue(key, forHTTPHeaderField: "Idempotency-Key") }
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let (data, response) = try await session.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if status == 401, let credential, credential == token { clearSession() }
        guard (200..<300).contains(status) else {
            struct Failure: Decodable { let detail: String? }
            let detail = try? JSONDecoder().decode(Failure.self, from: data).detail
            throw ServiceError(status: status, message: detail ?? "请求失败（\(status)）")
        }
        return data
    }
}

private enum RiderKeychain {
    static let key: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "help.eurasia.rider",
        kSecAttrAccount as String: "session"
    ]

    static func read() -> String? {
        var query = key
        query[kSecReturnData as String] = true
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
              let bytes = item as? Data else { return nil }
        return String(data: bytes, encoding: .utf8)
    }

    static func write(_ value: String) throws {
        let bytes = Data(value.utf8)
        let update = SecItemUpdate(key as CFDictionary, [kSecValueData as String: bytes] as CFDictionary)
        if update == errSecSuccess { return }
        if update == errSecItemNotFound {
            var item = key
            item[kSecValueData as String] = bytes
            item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            if SecItemAdd(item as CFDictionary, nil) == errSecSuccess { return }
        }
        throw ServiceError(status: 0, message: "无法保存登录状态，请重试")
    }

    static func remove() { SecItemDelete(key as CFDictionary) }
}

struct Health: Decodable {
    let studentVerificationRequired: Bool
    let orderCommunicationRequired: Bool?
    let walletEnabled: Bool?
}

struct OrderPhone: Decodable { let phone: String }

struct OrderMessage: Decodable, Identifiable {
    let id: Int64
    let message: String
    let mine: Bool
    let createdAt: TimeInterval?
}

struct OrderMessagePage: Decodable {
    let items: [OrderMessage]
    let hasOlder: Bool
    let canSend: Bool
}
struct Rider: Decodable {
    let id: String
    let displayName: String
    let courierName: String?
    let roles: [String]
    let courierAccount: Bool
    let courierProfileComplete: Bool
    let phoneVerified: Bool?
}

struct RiderWallet: Decodable {
    let earningsCents: Int
    let canWithdraw: Bool
    let requests: [RiderWalletRequest]
}

struct RiderWalletRequest: Decodable, Identifiable {
    let id: String
    let kind: String
    let status: String
    let amountCents: Int
    let note: String?
    let requestedAt: TimeInterval
}
struct RiderProfile: Decodable {
    let online: Bool
    let locationSequence: Int
    let locationAt: TimeInterval?
}
struct RiderOrder: Decodable, Identifiable {
    let id: String
    let pickupName: String
    let deliveryName: String
    let pickupCode: String?
    let note: String?
    let status: String
    let deliveredAt: TimeInterval?
    let reviewed: Bool?
}
struct RiderHistory: Decodable {
    let items: [RiderOrder]
    let total: Int
}

struct RiderOrderReview: Decodable, Identifiable {
    let reviewerId: String
    let score: Int
    let comment: String
    var id: String { reviewerId }
}

struct RiderReviewState: Decodable {
    let courierId: String
    let canReview: Bool?
    let reviewed: Bool?
    let reviews: [RiderOrderReview]
}

struct RiderStop: Decodable { let orderId: String; let kind: String }
struct RiderRoute: Decodable { let stops: [RiderStop] }
struct RiderOffer: Decodable, Identifiable {
    let id: String
    let pickupName: String
    let deliveryName: String
    let distanceM: Double
    let amount: Decimal
}

struct RiderDashboard: Decodable {
    let profile: RiderProfile
    let tasks: [RiderOrder]
    let route: RiderRoute?
    let carriedCount: Int
    let manualClaim: Bool?
    let availableOrders: [RiderOffer]?
    let locationStale: Bool?
}

struct RiderStopCheck: Decodable {
    let distanceM: Double
    let waitSeconds: Int
}
