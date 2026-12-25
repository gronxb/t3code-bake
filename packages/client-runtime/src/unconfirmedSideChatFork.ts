import { CommandId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { canonicalJsonDigest } from "@t3tools/contracts/canonicalDigest";
import type { OrchestrationMessageContext } from "@t3tools/contracts/composerContext";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { remapComposerContextAttachments } from "@t3tools/shared/composerContextReferences";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { msg } from "gt-i18n";

export const FORGET_SIDE_CHAT_ATTEMPT = msg("Forget this send attempt?");
export const SIDE_CHAT_UNCONFIRMED = msg(
  "Delivery is unconfirmed. The original message may still arrive.",
);
export const FORGET_SIDE_CHAT_WARNING = msg(
  "Your draft will stay here. If you forget this attempt, sending again starts a separate side chat.",
);

const UnconfirmedSideChatFork = Schema.fromJsonString(
  Schema.Struct({
    targetThreadId: ThreadId,
    commandId: CommandId,
    messageId: Schema.optional(MessageId),
  }),
);
export type UnconfirmedSideChatFork = typeof UnconfirmedSideChatFork.Type;
const decode = Schema.decodeOption(UnconfirmedSideChatFork);
const encode = Schema.encodeSync(UnconfirmedSideChatFork);

// Doubling from one second, so a storage outage of about 17 minutes is ridden out.
const MAX_DELAYED_REMOVAL_RETRIES = 10;

/** Key-value storage that outlives a reload or restart; any call may throw. */
export interface UnconfirmedSideChatForkStorage {
  readonly getItem: (key: string) => string | null;
  readonly setItem: (key: string, value: string) => void | Promise<void>;
  readonly removeItem: (key: string) => void | Promise<void>;
}

export const sideChatHasStarted = (shell: {
  readonly latestRun: unknown;
  readonly latestUserMessageAt: unknown;
}) => shell.latestRun !== null || shell.latestUserMessageAt !== null;

// Draft ids survive upload retries and change when the user replaces a file, even with identical metadata.
export const sideChatTurnKey = (message: {
  readonly text: string;
  readonly attachments: ReadonlyArray<{ readonly id?: string | undefined }>;
  readonly draftAttachments: ReadonlyArray<{ readonly id: string }>;
  readonly context?: OrchestrationMessageContext | undefined;
}) =>
  canonicalJsonDigest([
    message.text,
    message.draftAttachments.map(({ id }) => id),
    remapComposerContextAttachments(message.context, message.attachments, message.draftAttachments),
  ]);

/**
 * Fork-only retries share the parent's original key. Each unanswered turn has its own key so
 * sending an edited draft cannot evict the ids needed to confirm the original.
 */
export function makeUnconfirmedSideChatForks(storage: () => UnconfirmedSideChatForkStorage) {
  const written = new Map<string, UnconfirmedSideChatFork | null>();
  const busy = new Set<string>();
  const waiting = new Map<string, Array<(failure?: { readonly cause: unknown }) => void>>();
  const keyOf = (parent: ScopedThreadRef, turnKey?: string) => {
    const key = `t3code.side-chat-unconfirmed-fork.${parent.environmentId}.${parent.threadId}`;
    return turnKey === undefined ? key : `${key}.${turnKey}`;
  };

  const settle = (key: string, failure?: { readonly cause: unknown }) => {
    const waiters = waiting.get(key);
    waiting.delete(key);
    for (const done of waiters ?? []) done(failure);
  };

  const persist = (key: string, removalRetries = 0): void => {
    const fork = written.get(key) ?? null;
    // A cleared fork left in storage would come back after a restart.
    const retryRemoval = () => {
      if (removalRetries === 0) return persist(key, 1);
      if (removalRetries > MAX_DELAYED_REMOVAL_RETRIES) return;
      // oxlint-disable-next-line effecttsgo/global-timers -- Clients call this outside an Effect runtime.
      setTimeout(
        () => {
          if (written.get(key) === null && !busy.has(key)) persist(key, removalRetries + 1);
        },
        1_000 * 2 ** (removalRetries - 1),
      );
    };
    const finish = (failure?: { readonly cause: unknown }) => {
      // A newer value waited for this one to settle.
      if ((written.get(key) ?? null) !== fork) return persist(key);
      if (fork === null) {
        if (failure) retryRemoval();
        else written.delete(key);
      }
      settle(key, failure);
    };
    try {
      const pending =
        fork !== null ? storage().setItem(key, encode(fork)) : storage().removeItem(key);
      if (pending === undefined) return finish();
      // A phone stores asynchronously. Mask the old value until a deletion succeeds, and hold back
      // a newer value until this one settles: the deletion can erase it or make storing it throw.
      busy.add(key);
      const settled = (failure?: { readonly cause: unknown }) => {
        busy.delete(key);
        finish(failure);
      };
      pending.then(
        () => settled(),
        (cause: unknown) => settled({ cause }),
      );
    } catch (cause) {
      finish({ cause });
    }
  };

  const write = (
    parent: ScopedThreadRef,
    fork: UnconfirmedSideChatFork | null,
    turnKey?: string,
  ) => {
    const key = keyOf(parent, turnKey);
    written.set(key, fork);
    if (!busy.has(key)) persist(key);
  };

  /** Like `write`, and settles once the storage has the fork or has refused it. */
  const store = (
    parent: ScopedThreadRef,
    fork: UnconfirmedSideChatFork,
    turnKey?: string,
  ): Promise<void> =>
    new Promise((resolve, reject) => {
      const key = keyOf(parent, turnKey);
      waiting.set(key, [
        ...(waiting.get(key) ?? []),
        (failure) => (failure ? reject(failure.cause) : resolve()),
      ]);
      write(parent, fork, turnKey);
    });

  const read = (parent: ScopedThreadRef, turnKey?: string): UnconfirmedSideChatFork | null => {
    const key = keyOf(parent, turnKey);
    if (written.has(key)) return written.get(key) ?? null;
    try {
      const stored = storage().getItem(key);
      return stored ? Option.getOrNull(decode(stored)) : null;
    } catch {
      return null;
    }
  };

  const clear = (parent: ScopedThreadRef, commandId: CommandId, turnKey?: string) => {
    if (read(parent, turnKey)?.commandId === commandId) write(parent, null, turnKey);
  };

  const readReusable = (
    parent: ScopedThreadRef,
    readShell: (targetThreadId: ThreadId) => Parameters<typeof sideChatHasStarted>[0] | null,
    turnKey?: string,
  ) => {
    if (turnKey !== undefined) {
      const turn = read(parent, turnKey);
      if (turn?.messageId !== undefined) return turn;
    }
    const stored = read(parent);
    if (stored === null) return null;
    const shell = readShell(stored.targetThreadId);
    if (shell === null || !sideChatHasStarted(shell)) return stored;
    write(parent, null);
    return null;
  };

  return { write, store, clear, readReusable };
}
