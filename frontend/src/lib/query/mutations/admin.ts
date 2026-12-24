import { useMutation, useQueryClient } from "@tanstack/react-query";
import * as api from "@/lib/api";
import type { DirectoryUser } from "@/lib/types";
import { invalidateAfterUserRoleUpdate } from "../invalidators";
import { queryKeys } from "../keys";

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
