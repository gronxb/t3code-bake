// SecureStorage on the web keeps secrets in memory, until the page is closed: a browser has no store
// that other scripts of the page cannot read. The web build of this app is for tests; phones and
// desktops use the system's store. Spec: SecureStorage.native.ts.
import { registerWebModule } from "@bake-native/core";
import type { SecureStorage } from "./SecureStorage.native";

const items = new Map<string, string>();

const web: SecureStorage = {
  async getItem(key) {
    return items.get(key) ?? null;
  },
  getItemSync(key) {
    return items.get(key) ?? null;
  },
  async setItem(key, value) {
    items.set(key, value);
  },
  async deleteItem(key) {
    items.delete(key);
  },
};

registerWebModule("SecureStorage", web);
