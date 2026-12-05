// Data side of the "Today" widget: sources from the shared keychain, `GET /v1/today` per source,
// a per-source cache, and the merge the views draw. No SwiftUI here; layout is TodayViews.swift.
// Spec: design/widget/SPEC.md (Marginalia's project files), TodaySummary v1.
// Shared by every app through @platform/app (ios-widget/); the hosting app's values come from its
// Info.plist (WidgetConfig below), so nothing here names an app.

import Foundation
import Security

// MARK: - TodaySummary v1 (lenient: unknown fields are ignored, a bad ring or highlight is dropped)

struct TodaySummary: Codable, Equatable, Sendable {
  struct App: Codable, Equatable, Sendable {
    var id: String
    var name: String
    var link: String?
  }

  struct Ring: Codable, Equatable, Sendable {
    var id: String
    var label: String
    var value: Double
    var goal: Double
    var unit: String
  }

  struct Streak: Codable, Equatable, Sendable {
    var current: Int
    var countedToday: Bool
    var label: String?
  }

  struct Highlight: Codable, Equatable, Sendable {
    var id: String
    var text: String
    var detail: String?
    var at: String?
    var priority: Int
    var link: String?
  }

  var v: Int
  var app: App
  var date: String
  var generatedAt: String
  var refreshAfter: String?
  var status: String?
  var rings: [Ring]
  var streak: Streak?
  var highlights: [Highlight]

  private enum CodingKeys: String, CodingKey {
    case v, app, date, generatedAt, refreshAfter, status, rings, streak, highlights
  }

  init(
    v: Int, app: App, date: String, generatedAt: String, refreshAfter: String? = nil,
    status: String? = nil, rings: [Ring] = [], streak: Streak? = nil, highlights: [Highlight] = []
  ) {
    self.v = v
    self.app = app
    self.date = date
    self.generatedAt = generatedAt
    self.refreshAfter = refreshAfter
    self.status = status
    self.rings = rings
    self.streak = streak
    self.highlights = highlights
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    v = try c.decode(Int.self, forKey: .v)
    app = try c.decode(App.self, forKey: .app)
    date = try c.decode(String.self, forKey: .date)
    generatedAt = (try? c.decodeIfPresent(String.self, forKey: .generatedAt)) ?? ""
    refreshAfter = try? c.decodeIfPresent(String.self, forKey: .refreshAfter)
    status = try? c.decodeIfPresent(String.self, forKey: .status)
    rings = ((try? c.decodeIfPresent([Lossy<Ring>].self, forKey: .rings)) ?? [])
      .compactMap { $0.value }
      .filter { $0.goal > 0 }
    streak = try? c.decodeIfPresent(Streak.self, forKey: .streak)
    highlights = ((try? c.decodeIfPresent([Lossy<Highlight>].self, forKey: .highlights)) ?? [])
      .compactMap { $0.value }
  }
}

/// Decodes one array element, or nil when that element is malformed, so one bad entry does not drop the rest.
private struct Lossy<T: Decodable>: Decodable {
  let value: T?
  init(from decoder: Decoder) throws {
    value = try? T(from: decoder)
  }
}

// MARK: - Sources (one keychain item per app)

/// What each app stores in the shared keychain group (JSON, UTF-8).
struct WidgetSource: Decodable, Equatable, Sendable {
  var appId: String
  var name: String
  var baseUrl: String
  var token: String
  var scheme: String?
}

/// The hosting app's settings, from the widget extension's Info.plist.
enum WidgetConfig {
  private static func string(_ key: String) -> String? {
    guard let value = Bundle.main.object(forInfoDictionaryKey: key) as? String, !value.isEmpty else { return nil }
    return value
  }

  /// Shared keychain access group "<TEAMID>.<group>" (PlatformWidgetAccessGroup), also in the
  /// extension's keychain-access-groups entitlement.
  static let accessGroup = string("PlatformWidgetAccessGroup") ?? ""
  /// The source listed first (PlatformWidgetFirstAppId), usually the hosting app.
  static let firstAppId = string("PlatformWidgetFirstAppId")
  /// The hosting app's name in "Open <name> to set up" (PlatformWidgetHostName).
  static let hostName = string("PlatformWidgetHostName") ?? "the app"
  /// Opens the hosting app (PlatformWidgetHostLink, e.g. "myapp://").
  static let hostLink = string("PlatformWidgetHostLink").flatMap { URL(string: $0) }
}

enum SourceStore {
  static let accessGroup = WidgetConfig.accessGroup
  static let service = "personal.widget.sources"
  static let firstAppId = WidgetConfig.firstAppId

  /// expo-secure-store (SDK 58) writes items without `requireAuthentication` under the service
  /// "<keychainService>:no-auth" (and ":auth" for biometric items, never read here), with the key as
  /// UTF-8 `Data` in both the account and generic attributes and the value as UTF-8 data. Apps writing
  /// natively may use the bare service, so both are read; the JSON's `appId` identifies the source.
  static let services = [service + ":no-auth", service]

  static func load() -> [WidgetSource] {
    var byApp: [String: WidgetSource] = [:]
    var order: [String] = []
    for service in services {
      for data in items(service: service) {
        guard let source = try? JSONDecoder().decode(WidgetSource.self, from: data),
          !source.appId.isEmpty, !source.token.isEmpty, URL(string: source.baseUrl) != nil
        else { continue }
        if byApp[source.appId] == nil {
          byApp[source.appId] = source
          order.append(source.appId)
        }
      }
    }
    // Keychain order is undefined: the first app (WidgetConfig.firstAppId) first, then by name.
    return order.compactMap { byApp[$0] }.sorted { a, b in
      if (a.appId == firstAppId) != (b.appId == firstAppId) { return a.appId == firstAppId }
      return a.name.localizedCaseInsensitiveCompare(b.name) == .orderedAscending
    }
  }

  private static func items(service: String) -> [Data] {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccessGroup as String: accessGroup,
      kSecMatchLimit as String: kSecMatchLimitAll,
      kSecReturnAttributes as String: true,
      kSecReturnData as String: true,
    ]
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    guard status == errSecSuccess else { return [] }
    if let rows = result as? [[String: Any]] {
      return rows.compactMap { $0[kSecValueData as String] as? Data }
    }
    if let row = result as? [String: Any], let data = row[kSecValueData as String] as? Data {
      return [data]
    }
    return []
  }
}

// MARK: - Fetch and cache

struct SourceResult: Sendable {
  var source: WidgetSource
  var summary: TodaySummary?
  /// From the cache and not dated today.
  var stale: Bool
}

enum TodayFetcher {
  static let timeout: TimeInterval = 10

  private static let session: URLSession = {
    let config = URLSessionConfiguration.ephemeral
    config.timeoutIntervalForRequest = timeout
    config.timeoutIntervalForResource = timeout
    config.requestCachePolicy = .reloadIgnoringLocalCacheData
    config.waitsForConnectivity = false
    return URLSession(configuration: config)
  }()

  /// Every source's summary, in source order, fetched in parallel.
  static func loadAll(_ sources: [WidgetSource]) async -> [SourceResult] {
    await withTaskGroup(of: (Int, SourceResult).self) { group in
      for (index, source) in sources.enumerated() {
        group.addTask { (index, await TodayFetcher.load(source)) }
      }
      var results: [(Int, SourceResult)] = []
      for await result in group { results.append(result) }
      return results.sorted { $0.0 < $1.0 }.map { $0.1 }
    }
  }

  static func load(_ source: WidgetSource) async -> SourceResult {
    if let fresh = await fetch(source) {
      TodayCache.save(fresh, appId: source.appId)
      return SourceResult(source: source, summary: fresh, stale: false)
    }
    guard let cached = TodayCache.load(appId: source.appId) else {
      return SourceResult(source: source, summary: nil, stale: false)
    }
    return SourceResult(source: source, summary: cached, stale: cached.date != localDate(Date()))
  }

  private static func fetch(_ source: WidgetSource) async -> TodaySummary? {
    let base = source.baseUrl.hasSuffix("/") ? String(source.baseUrl.dropLast()) : source.baseUrl
    guard let url = URL(string: base + "/v1/today") else { return nil }
    var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
    request.httpMethod = "GET"
    request.setValue("Bearer \(source.token)", forHTTPHeaderField: "Authorization")
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    do {
      let (data, response) = try await session.data(for: request)
      guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else { return nil }
      return try JSONDecoder().decode(TodaySummary.self, from: data)
    } catch {
      return nil
    }
  }

  /// "yyyy-MM-dd" in the phone's zone.
  static func localDate(_ date: Date) -> String {
    let formatter = DateFormatter()
    formatter.calendar = Calendar(identifier: .gregorian)
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.timeZone = TimeZone.current
    formatter.dateFormat = "yyyy-MM-dd"
    return formatter.string(from: date)
  }
}

/// The last good summary per source, as JSON in the extension's own Caches directory.
enum TodayCache {
  private static var directory: URL? {
    guard let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first else { return nil }
    return caches.appendingPathComponent("today-summaries", isDirectory: true)
  }

  private static func file(appId: String) -> URL? {
    let safe = appId.unicodeScalars.map { CharacterSet.alphanumerics.contains($0) || $0 == "-" ? Character($0) : "_" }
    return directory?.appendingPathComponent(String(safe) + ".json")
  }

  static func save(_ summary: TodaySummary, appId: String) {
    guard let dir = directory, let url = file(appId: appId), let data = try? JSONEncoder().encode(summary) else { return }
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    try? data.write(to: url, options: .atomic)
  }

  static func load(appId: String) -> TodaySummary? {
    guard let url = file(appId: appId), let data = try? Data(contentsOf: url) else { return nil }
    return try? JSONDecoder().decode(TodaySummary.self, from: data)
  }
}

// MARK: - Merged model the views draw

struct TodayModel: Sendable {
  struct RingItem: Identifiable, Equatable, Sendable {
    var id: String
    var label: String
    var value: Double
    var goal: Double
    var unit: String
    var progress: Double { goal > 0 ? min(max(value / goal, 0), 1) : 0 }
  }

  /// No source in the keychain: the app has not been opened and signed in yet.
  var configured: Bool
  var rings: [RingItem]
  var streak: TodaySummary.Streak?
  var status: String?
  var highlights: [TodaySummary.Highlight]
  var stale: Bool
  var link: URL?

  static let maxRings = 3

  static let empty = TodayModel(
    configured: false, rings: [], streak: nil, status: nil, highlights: [], stale: false, link: nil)

  static func merge(_ results: [SourceResult]) -> TodayModel {
    guard !results.isEmpty else { return .empty }
    let summaries = results.compactMap { $0.summary }
    var rings: [RingItem] = []
    for summary in summaries {
      for ring in summary.rings where rings.count < maxRings {
        rings.append(
          RingItem(
            id: summary.app.id + "." + ring.id, label: ring.label, value: ring.value, goal: ring.goal,
            unit: ring.unit))
      }
    }
    let highlights = summaries.flatMap { $0.highlights }.enumerated().sorted { a, b in
      if a.element.priority != b.element.priority { return a.element.priority > b.element.priority }
      let ta = a.element.at.flatMap(parseInstant)
      let tb = b.element.at.flatMap(parseInstant)
      switch (ta, tb) {
      case let (x?, y?) where x != y: return x > y  // newer first
      case (.some, .none): return true
      case (.none, .some): return false
      default: return a.offset < b.offset
      }
    }.map { $0.element }
    let first = results.first
    return TodayModel(
      configured: true,
      rings: rings,
      streak: summaries.first(where: { $0.streak != nil })?.streak,
      status: summaries.first?.status,
      highlights: highlights,
      stale: results.contains { $0.stale },
      link: first.flatMap { linkURL(source: $0.source, summary: $0.summary) })
  }

  /// When the timeline should refresh: the earliest `refreshAfter`, else 20 min, clamped to 15..60 min.
  static func refreshDate(_ results: [SourceResult], now: Date) -> Date {
    let asked = results.compactMap { $0.summary?.refreshAfter.flatMap(parseInstant) }.min()
    let wanted = asked ?? now.addingTimeInterval(20 * 60)
    let lower = now.addingTimeInterval(15 * 60)
    let upper = now.addingTimeInterval(60 * 60)
    return min(max(wanted, lower), upper)
  }

  private static func linkURL(source: WidgetSource, summary: TodaySummary?) -> URL? {
    if let scheme = source.scheme, !scheme.isEmpty {
      let text = scheme.contains("://") ? scheme : scheme + "://"
      if let url = URL(string: text) { return url }
    }
    return summary?.app.link.flatMap { URL(string: $0) }
  }
}

/// ISO 8601 instant, with or without fractional seconds.
func parseInstant(_ text: String) -> Date? {
  let withFraction = ISO8601DateFormatter()
  withFraction.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
  if let date = withFraction.date(from: text) { return date }
  let plain = ISO8601DateFormatter()
  plain.formatOptions = [.withInternetDateTime]
  return plain.date(from: text)
}

// MARK: - Sample (placeholder and widget gallery)

extension TodayModel {
  static let sample = TodayModel(
    configured: true,
    rings: [
      RingItem(id: "be.today", label: "Learning", value: 14, goal: 20, unit: "min"),
      RingItem(id: "health.move", label: "Move", value: 22, goal: 30, unit: "min"),
    ],
    streak: TodaySummary.Streak(current: 23, countedToday: false, label: nil),
    status: "6 min left",
    highlights: [
      TodaySummary.Highlight(
        id: "sample", text: "3 cards to review", detail: nil, at: nil, priority: 1, link: nil)
    ],
    stale: false,
    link: WidgetConfig.hostLink)
}
