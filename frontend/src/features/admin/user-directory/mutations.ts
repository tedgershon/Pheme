import { useMutation, useQueryClient } from "@tanstack/react-query";
import * as api from "@/lib/api";
import { invalidateAfterUserRoleUpdate } from "@/lib/query/invalidators";
import { queryKeys } from "@/lib/query/keys";
import type { DirectoryUser } from "@/lib/types";

export function useUpdateUserRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { userId: string; role: string }) =>
      api.updateUserRole(vars.userId, vars.role),
    // Show the new role in every loaded directory at once; the refetch that
    // follows keeps the active filter and order.
    onSuccess: (updated) => {
      qc.setQueriesData<DirectoryUser[]>(
        { queryKey: queryKeys.admin.usersAll },
        (users) =>
          users?.map((u) =>
            u.id === updated.id ? { ...u, role: updated.role } : u,
          ),
      );
    },
    onSettled: () => invalidateAfterUserRoleUpdate(qc),
  });
}
