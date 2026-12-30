/** What a native dialog that asks for files offers. */
export interface FilePicker {
  title: string;
  buttonLabel: string;
  /** File types offered first; "All Files" is always added after them. */
  filters: { name: string; extensions: string[] }[];
  /** Whether several files can be picked in one go. */
  multiple: boolean;
}
