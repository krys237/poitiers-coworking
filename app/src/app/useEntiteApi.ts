// Hooks centraux d'accès aux requêtes/mutations scopées par société.
// Injectent automatiquement `entiteId` depuis `useEntite()` et passent `"skip"` tant que
// la société active n'est pas encore chargée — équivalent React de l'intercepteur `X-Tenant`.

import { useCallback } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReference } from "convex/server";
import type { Id } from "../../convex/_generated/dataModel";
import { useEntite } from "./EntiteActive";

export function useEntiteId(): Id<"entites"> | undefined {
  const { entiteId } = useEntite();
  return entiteId as Id<"entites"> | undefined;
}

export function useEntiteQuery<Query extends FunctionReference<"query">>(
  queryRef: Query,
  args: Omit<Query["_args"], "entiteId"> | "skip" = {} as Omit<Query["_args"], "entiteId">,
): Query["_returnType"] | undefined {
  const entiteId = useEntiteId();
  const skip = !entiteId || args === "skip";
  return useQuery(
    queryRef,
    skip ? ("skip" as any) : ({ ...(args as Record<string, unknown>), entiteId } as any),
  );
}

export function useEntiteMutation<Mutation extends FunctionReference<"mutation">>(
  mutationRef: Mutation,
) {
  const entiteId = useEntiteId();
  const exec = useMutation(mutationRef);
  return useCallback(
    (args: Omit<Mutation["_args"], "entiteId"> = {} as Omit<Mutation["_args"], "entiteId">) => {
      if (!entiteId) {
        return Promise.reject(new Error("Société active en cours de chargement."));
      }
      return exec({ ...(args as Record<string, unknown>), entiteId } as any);
    },
    [exec, entiteId],
  );
}
