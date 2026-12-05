import type { ComponentType } from "react";

/**
 * The native date picker DateRow / TimeRow use on iOS, given by the app (the library does not import a native
 * module from its main entry). Install it once at startup with
 * `installNativeDatePicker()` from `@platform/ui/forms/native-date-picker` (needs
 * `@react-native-community/datetimepicker` in the app), or pass any component with these props to
 * `configureDatePicker`. Without one, and on Android, the rows use the library's own calendar and steppers;
 * on web they always use the browser's date / time inputs.
 */
export type NativeDatePickerProps = {
  value: Date;
  mode: "date" | "time" | "datetime";
  display: "inline" | "spinner" | "compact";
  onChange: (event: { type: string }, date?: Date) => void;
  minimumDate?: Date;
  maximumDate?: Date;
  themeVariant?: "light" | "dark";
  textColor?: string;
  accentColor?: string;
  minuteInterval?: 1 | 2 | 3 | 4 | 5 | 6 | 10 | 12 | 15 | 20 | 30;
  testID?: string;
};

let picker: ComponentType<NativeDatePickerProps> | null = null;

/** Sets (or with null clears) the native picker. */
export function configureDatePicker(options: { picker: ComponentType<NativeDatePickerProps> | null }) {
  picker = options.picker;
}

/** The configured native picker, or null. */
export const nativeDatePicker = (): ComponentType<NativeDatePickerProps> | null => picker;
