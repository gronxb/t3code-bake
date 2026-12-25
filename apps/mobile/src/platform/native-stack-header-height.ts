import { createContext } from "react";

/** How far the native bar covers a page from its top. This app's own bars stand above the page. */
export const HeaderHeightContext = createContext<number | undefined>(undefined);
