// Entry point of the "Today" widget extension: the widget, its timeline provider and entry.
// Data: TodayData.swift. Layout: TodayViews.swift.

import SwiftUI
import WidgetKit

struct TodayEntry: TimelineEntry {
  let date: Date
  let model: TodayModel
}

struct TodayProvider: TimelineProvider {
  func placeholder(in context: Context) -> TodayEntry {
    TodayEntry(date: Date(), model: .sample)
  }

  func getSnapshot(in context: Context, completion: @escaping (TodayEntry) -> Void) {
    if context.isPreview {
      completion(TodayEntry(date: Date(), model: .sample))
      return
    }
    Task {
      let (entry, _) = await Self.load()
      completion(entry)
    }
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<TodayEntry>) -> Void) {
    Task {
      let (entry, refresh) = await Self.load()
      completion(Timeline(entries: [entry], policy: .after(refresh)))
    }
  }

  private static func load() async -> (TodayEntry, Date) {
    let now = Date()
    let sources = SourceStore.load()
    guard !sources.isEmpty else {
      return (TodayEntry(date: now, model: .empty), now.addingTimeInterval(60 * 60))
    }
    let results = await TodayFetcher.loadAll(sources)
    return (
      TodayEntry(date: now, model: TodayModel.merge(results)),
      TodayModel.refreshDate(results, now: now)
    )
  }
}

struct TodayWidget: Widget {
  let kind = "Today"

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: TodayProvider()) { entry in
      TodayView(entry: entry)
    }
    .configurationDisplayName("Today")
    .description("Today's minutes, streak and what needs you, from your apps.")
    .supportedFamilies([.systemSmall, .systemMedium, .accessoryCircular, .accessoryRectangular])
  }
}

@main
struct TodayWidgetBundle: WidgetBundle {
  var body: some Widget {
    TodayWidget()
  }
}
