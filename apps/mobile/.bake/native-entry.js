import "C:\\scratch\\worktrees\\t3code-bake\\node_modules\\.pnpm\\@bake-native+core@0.13.0\\node_modules\\@bake-native\\core\\src\\controls.css";
import "C:\\scratch\\worktrees\\t3code-bake\\node_modules\\.pnpm\\@bake-native+react@0.13.0_@_06eb74247ad325a36efc7b7af00b0ca1\\node_modules\\@bake-native\\react\\src\\primitives.css";
import "C:\\scratch\\worktrees\\t3code-bake\\apps\\mobile\\.bake\\fonts\\20ccb90498d8ca51\\36e6871110b57d03.css";
import "C:\\scratch\\worktrees\\t3code-bake\\apps\\mobile\\.bake\\fonts\\568dafd2db372853\\593f23129c6130bd.css";
import "C:\\scratch\\worktrees\\t3code-bake\\apps\\mobile\\.bake\\fonts\\3764a2ce62fa9559\\6772ed7d9fbcd3d3.css";
import "C:\\scratch\\worktrees\\t3code-bake\\apps\\mobile\\.bake\\fonts\\d97946186e97f8d7\\c1351c15ad49d83f.css";
import "C:\\scratch\\worktrees\\t3code-bake\\apps\\mobile\\.bake\\fonts\\b6c0199cf7c7483c\\4b80db122dbd96aa.css";

import { __resolveRegisteredScreen as __bakeResolveRegisteredScreen } from "C:\\scratch\\worktrees\\t3code-bake\\node_modules\\.pnpm\\@bake-native+core@0.13.0\\node_modules\\@bake-native\\core\\src\\screen.js";
import * as App from '../src/App.tsx';
import { mount } from "@bake-native/react/renderer";
const __bakeExplicitApp = App.App ?? App.default;
const C = __bakeExplicitApp ?? __bakeResolveRegisteredScreen()?.Component;
if (!C) throw new Error('src/App.tsx must export a component (App or default) or call registerScreen(...)');
mount(C);