import CoreLocation
import UIKit

@MainActor
final class RiderLocation: NSObject, @preconcurrency CLLocationManagerDelegate {
    private let manager = CLLocationManager()
    private var pending: CheckedContinuation<CLLocation, Error>?
    private var timeout: Task<Void, Never>?
    private var wantsTracking = false
    var onObservation: ((CLLocation) -> Void)?
    var onError: ((String?) -> Void)?
    private var latest: CLLocation?
    var needsSettings: Bool {
        [.denied, .restricted].contains(manager.authorizationStatus) ||
            (manager.authorizationStatus != .notDetermined && manager.accuracyAuthorization == .reducedAccuracy)
    }

    override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyBest
        manager.activityType = .other
        manager.distanceFilter = kCLDistanceFilterNone
        manager.pausesLocationUpdatesAutomatically = false
    }

    func startTracking() {
        wantsTracking = true
        if manager.authorizationStatus == .notDetermined { manager.requestWhenInUseAuthorization() }
        else { locationManagerDidChangeAuthorization(manager) }
    }

    func stopTracking() {
        wantsTracking = false
        latest = nil
        manager.stopUpdatingLocation()
        manager.allowsBackgroundLocationUpdates = false
        finish(.failure(CancellationError()))
    }

    func locate() async throws -> CLLocation {
        if pending != nil { throw ServiceError(status: 0, message: "正在获取位置，请稍候") }
        if [.denied, .restricted].contains(manager.authorizationStatus) {
            throw ServiceError(status: 0, message: "请在系统设置中允许位置权限")
        }
        if manager.authorizationStatus != .notDetermined && manager.accuracyAuthorization == .reducedAccuracy {
            throw ServiceError(status: 0, message: "请在系统设置中开启精确位置")
        }
        if let latest, (-5...15).contains(-latest.timestamp.timeIntervalSinceNow) { return latest }
        return try await withCheckedThrowingContinuation { continuation in
            pending = continuation
            timeout = Task { @MainActor [weak self] in
                do { try await Task.sleep(for: .seconds(20)) } catch { return }
                self?.finish(.failure(ServiceError(status: 0, message: "定位超时或精度不足，请到开阔处重试")))
            }
            if manager.authorizationStatus == .notDetermined {
                manager.requestWhenInUseAuthorization()
            } else {
                manager.startUpdatingLocation()
            }
        }
    }

    private func finish(_ result: Result<CLLocation, Error>) {
        guard let continuation = pending else { return }
        self.pending = nil
        timeout?.cancel()
        timeout = nil
        if !wantsTracking { manager.stopUpdatingLocation() }
        continuation.resume(with: result)
    }

    private func updateTracking() {
        let authorized = [.authorizedAlways, .authorizedWhenInUse].contains(manager.authorizationStatus)
        guard authorized, wantsTracking || pending != nil else { return }
        manager.allowsBackgroundLocationUpdates = wantsTracking
        manager.showsBackgroundLocationIndicator = wantsTracking
        manager.startUpdatingLocation()
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        guard wantsTracking || pending != nil else { return }
        if [.denied, .restricted].contains(manager.authorizationStatus) {
            latest = nil
            manager.stopUpdatingLocation()
            let message = "请在系统设置中允许位置权限"
            finish(.failure(ServiceError(status: 0, message: message)))
            if wantsTracking { onError?(message) }
        } else if manager.authorizationStatus != .notDetermined {
            if manager.accuracyAuthorization == .reducedAccuracy {
                latest = nil
                manager.stopUpdatingLocation()
                let message = "请在系统设置中开启精确位置"
                finish(.failure(ServiceError(status: 0, message: message)))
                if wantsTracking { onError?(message) }
            } else {
                onError?(nil)
                updateTracking()
            }
        }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard wantsTracking || pending != nil, !needsSettings, let sample = locations.last, (0...80).contains(sample.horizontalAccuracy),
              (-5...30).contains(-sample.timestamp.timeIntervalSinceNow) else { return }
        latest = sample
        onError?(nil)
        if pending != nil { finish(.success(sample)) }
        else if wantsTracking { onObservation?(sample) }
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        if (error as? CLError)?.code == .locationUnknown { return }
        finish(.failure(error))
        if wantsTracking { onError?("位置获取失败，请检查手机定位权限") }
    }
}
