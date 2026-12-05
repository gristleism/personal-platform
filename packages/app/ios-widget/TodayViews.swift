// Layout of the "Today" widget, direction "A · Rings" from the design canvas (are.na style:
// Helvetica Neue, sizes 13/16/20, regular weight, monochrome). All visual values live in this file;
// the data comes ready-merged as `TodayModel` (TodayData.swift), so another direction only changes this file.

import SwiftUI
import WidgetKit

// MARK: - Tokens

private enum Size {
  static let small: CGFloat = 13
  static let body: CGFloat = 16
  static let large: CGFloat = 20
}

private func helvetica(_ size: CGFloat) -> Font {
  .custom("Helvetica Neue", fixedSize: size)
}

private struct Palette {
  let background: Color
  let ink: Color
  let muted: Color
  let line: Color
  let track: Color

  static let light = Palette(
    background: Color(hex: 0xFFFFFF), ink: Color(hex: 0x333333), muted: Color(hex: 0x696969),
    line: Color(hex: 0xDEDEDE), track: Color(hex: 0xEDEDED))
  static let dark = Palette(
    background: Color(hex: 0x000000), ink: Color(hex: 0xE5E5E5), muted: Color(hex: 0xB2B2B2),
    line: Color(hex: 0x333333), track: Color(hex: 0x262626))

  static func of(_ scheme: ColorScheme) -> Palette { scheme == .dark ? .dark : .light }

  /// First ring ink, second muted, a third (another app) ink at half strength.
  func ring(_ index: Int) -> Color {
    switch index {
    case 0: return ink
    case 1: return muted
    default: return ink.opacity(0.5)
    }
  }
}

private extension Color {
  init(hex: UInt32) {
    self.init(
      .sRGB,
      red: Double((hex >> 16) & 0xFF) / 255,
      green: Double((hex >> 8) & 0xFF) / 255,
      blue: Double(hex & 0xFF) / 255,
      opacity: 1)
  }
}

private enum Copy {
  static let setUp = "Open \(WidgetConfig.hostName) to set up"
  static let unavailable = "Not available right now"
  static let stale = "Not up to date"
  static func day(_ n: Int) -> String { "day \(n)" }
}

// MARK: - Root

struct TodayView: View {
  let entry: TodayEntry
  @Environment(\.widgetFamily) private var family
  @Environment(\.colorScheme) private var scheme

  var body: some View {
    let palette = Palette.of(scheme)
    content(palette)
      .containerBackground(isAccessory ? Color.clear : palette.background, for: .widget)
      .widgetURL(entry.model.link)
  }

  private var isAccessory: Bool {
    family == .accessoryCircular || family == .accessoryRectangular
  }

  @ViewBuilder
  private func content(_ palette: Palette) -> some View {
    let model = entry.model
    if !model.configured {
      EmptyStateView(family: family, palette: palette)
    } else {
      switch family {
      case .systemMedium: MediumView(model: model, palette: palette)
      case .accessoryCircular: CircularView(model: model)
      case .accessoryRectangular: RectangularView(model: model)
      default: SmallView(model: model, palette: palette)
      }
    }
  }
}

// MARK: - Parts

private struct RingsView: View {
  let rings: [TodayModel.RingItem]
  let diameter: CGFloat
  let lineWidth: CGFloat
  let gap: CGFloat
  /// Lock screen: drawn in the system's tint, rings told apart by strength only.
  var accessory = false
  var palette: Palette = .light

  var body: some View {
    ZStack {
      ForEach(Array(rings.prefix(TodayModel.maxRings).enumerated()), id: \.element.id) { index, ring in
        let inset = CGFloat(index) * (lineWidth + gap) + lineWidth / 2
        let size = max(diameter - inset * 2, 0)
        ZStack {
          Circle()
            .stroke(trackColor, style: StrokeStyle(lineWidth: lineWidth, lineCap: .butt))
          Circle()
            .trim(from: 0, to: ring.progress)
            .stroke(color(index), style: StrokeStyle(lineWidth: lineWidth, lineCap: .butt))
            .rotationEffect(.degrees(-90))
        }
        .frame(width: size, height: size)
      }
    }
    .frame(width: diameter, height: diameter)
    .accessibilityHidden(true)
  }

  private var trackColor: Color {
    accessory ? Color.primary.opacity(0.2) : palette.track
  }

  private func color(_ index: Int) -> Color {
    guard accessory else { return palette.ring(index) }
    return Color.primary.opacity(index == 0 ? 1 : index == 1 ? 0.6 : 0.4)
  }
}

private struct Hairline: View {
  let color: Color
  @Environment(\.displayScale) private var displayScale

  var body: some View {
    Rectangle().fill(color).frame(height: 1 / max(displayScale, 1))
  }
}

private func formatMinutes(_ value: Double) -> String {
  let rounded = value.rounded()
  return rounded == value ? String(Int(value)) : String(format: "%.1f", value)
}

/// "14 of 20 min"
private func ringValue(_ ring: TodayModel.RingItem) -> String {
  "\(formatMinutes(ring.value)) of \(formatMinutes(ring.goal)) \(ring.unit)"
}

/// The line under the rings: the top highlight, or the stale note.
private func footnote(_ model: TodayModel) -> String? {
  if model.stale { return Copy.stale }
  return model.highlights.first?.text
}

// MARK: - Home screen

private struct SmallView: View {
  let model: TodayModel
  let palette: Palette

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack(alignment: .top, spacing: 0) {
        RingsView(rings: model.rings, diameter: 78, lineWidth: 7, gap: 2, palette: palette)
        Spacer(minLength: 4)
        if let streak = model.streak {
          Text(Copy.day(streak.current))
            .font(helvetica(Size.small))
            .foregroundStyle(palette.ink)
        }
      }
      Spacer(minLength: 4)
      Text(model.status ?? (model.rings.isEmpty ? Copy.unavailable : ""))
        .font(helvetica(Size.body))
        .foregroundStyle(palette.ink)
        .lineLimit(1)
        .minimumScaleFactor(0.8)
      if let note = footnote(model) {
        Text(note)
          .font(helvetica(Size.small))
          .foregroundStyle(palette.muted)
          .lineLimit(2)
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
  }
}

private struct MediumView: View {
  let model: TodayModel
  let palette: Palette

  var body: some View {
    HStack(alignment: .center, spacing: 16) {
      RingsView(rings: model.rings, diameter: 124, lineWidth: 10, gap: 3, palette: palette)
      VStack(alignment: .leading, spacing: 6) {
        if model.rings.isEmpty {
          Text(model.status ?? Copy.unavailable)
            .font(helvetica(Size.body))
            .foregroundStyle(palette.ink)
            .lineLimit(2)
        }
        ForEach(Array(model.rings.enumerated()), id: \.element.id) { index, ring in
          VStack(alignment: .leading, spacing: 1) {
            Text(ring.label)
              .font(helvetica(Size.small))
              .foregroundStyle(palette.muted)
              .lineLimit(1)
            Text(index == 0 ? withDay(ringValue(ring)) : ringValue(ring))
              .font(helvetica(Size.body))
              .foregroundStyle(palette.ink)
              .lineLimit(1)
              .minimumScaleFactor(0.8)
          }
        }
        if let note = footnote(model) {
          Hairline(color: palette.line)
          Text(note)
            .font(helvetica(Size.small))
            .foregroundStyle(palette.ink)
            .lineLimit(2)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
  }

  private func withDay(_ text: String) -> String {
    guard let streak = model.streak else { return text }
    return "\(text) · \(Copy.day(streak.current))"
  }
}

// MARK: - Lock screen

private struct CircularView: View {
  let model: TodayModel

  var body: some View {
    ZStack {
      AccessoryWidgetBackground()
      RingsView(rings: model.rings, diameter: 56, lineWidth: 4, gap: 1.5, accessory: true)
      if let first = model.rings.first {
        Text(formatMinutes(first.value))
          .font(helvetica(Size.body))
          .lineLimit(1)
          .minimumScaleFactor(0.6)
          .frame(maxWidth: 30)
      }
    }
    .widgetAccentable()
  }
}

private struct RectangularView: View {
  let model: TodayModel

  var body: some View {
    VStack(alignment: .leading, spacing: 1) {
      Text(firstLine)
        .font(helvetica(Size.body))
        .lineLimit(1)
        .minimumScaleFactor(0.8)
      if let note = footnote(model) {
        Text(note)
          .font(helvetica(Size.small))
          .lineLimit(2)
          .foregroundStyle(.secondary)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  private var firstLine: String {
    let status = model.status ?? (model.rings.first.map(ringValue) ?? Copy.unavailable)
    guard let streak = model.streak else { return status }
    return "\(status) · \(Copy.day(streak.current))"
  }
}

// MARK: - Empty state

private struct EmptyStateView: View {
  let family: WidgetFamily
  let palette: Palette

  var body: some View {
    switch family {
    case .accessoryCircular:
      ZStack {
        AccessoryWidgetBackground()
        Text("Set up")
          .font(helvetica(Size.small))
          .multilineTextAlignment(.center)
      }
    case .accessoryRectangular:
      Text(Copy.setUp)
        .font(helvetica(Size.small))
        .lineLimit(3)
        .frame(maxWidth: .infinity, alignment: .leading)
    default:
      Text(Copy.setUp)
        .font(helvetica(family == .systemMedium ? Size.large : Size.body))
        .foregroundStyle(palette.ink)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomLeading)
    }
  }
}
