import DateTimePicker from "@react-native-community/datetimepicker";
import type { ComponentType } from "react";
import { configureDatePicker, type NativeDatePickerProps } from "./datePicker";

/**
 * `@platform/ui/forms/native-date-picker`: the iOS picker for DateRow / TimeRow from
 * `@react-native-community/datetimepicker` (an optional peer: the app installs it, Expo SDK 58 pins 9.2.1:
 * `npx expo install @react-native-community/datetimepicker`). Call once at startup, e.g. in the root layout:
 *
 *   import { installNativeDatePicker } from "@platform/ui/forms/native-date-picker";
 *   installNativeDatePicker();
 *
 * Apps that never import this entry need nothing installed and get the library's own calendar.
 */
export function installNativeDatePicker() {
  configureDatePicker({ picker: DateTimePicker as unknown as ComponentType<NativeDatePickerProps> });
}
