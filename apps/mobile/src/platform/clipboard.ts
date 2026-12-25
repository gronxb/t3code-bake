import { Clipboard } from "../../native/clipboard/Clipboard.native";

export async function setStringAsync(text: string): Promise<boolean> {
  await Clipboard.writeText(text);
  return true;
}

export async function getStringAsync(): Promise<string> {
  return (await Clipboard.readText()) ?? "";
}
