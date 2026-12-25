// Upstream's hosted accounts. This port has none, so everybody is signed out.
import type { ReactNode } from "react";

interface ClerkUser {
  readonly id: string;
  readonly fullName: string | null;
  readonly imageUrl: string;
  readonly primaryEmailAddress: { readonly emailAddress: string } | null;
}
interface ClerkSession {
  readonly id: string;
  readonly user: ClerkUser;
  getToken(options?: object): Promise<string | null>;
}
interface Clerk {
  readonly loaded: boolean;
  readonly session: ClerkSession | null | undefined;
  readonly user: ClerkUser | null | undefined;
  addListener(listener: (resources: any) => void): () => void;
  signOut(options?: object): Promise<void>;
}
export const useAuth = (_options?: object) => ({
  isLoaded: true as boolean,
  isSignedIn: false as boolean,
  userId: null as string | null,
  getToken: async (_options?: object): Promise<string | null> => null,
  signOut: async (): Promise<void> => {},
});
export const useUser = () => ({
  isLoaded: true as boolean,
  isSignedIn: false as boolean,
  user: null as ClerkUser | null,
});
export function getClerkInstance(_options?: object): Clerk {
  throw new Error("Accounts are not in this version.");
}
export const ClerkProvider = (props: {
  readonly children: ReactNode;
  readonly [option: string]: any;
}) => props.children;
export const resourceCache = undefined;
export const tokenCache = undefined;
export const AuthView = (_props: { readonly [prop: string]: any }): ReactNode => null;
export const UserProfileView = (_props: { readonly [prop: string]: any }): ReactNode => null;
export type UserProfileCustomPage = Readonly<Record<string, any>>;
