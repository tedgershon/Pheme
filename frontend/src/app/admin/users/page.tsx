"use client";

import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { parseApiError } from "@/lib/api";
import { useUpdateUserRole } from "@/lib/query/mutations/admin";
import { userDirectoryQuery } from "@/lib/query/queries/admin";
import { useMe } from "@/lib/query/queries/auth";

function accountCount(n: number) {
  return `${n} ${n === 1 ? "account" : "accounts"}`;
}

export default function AdminUsersPage() {
  const router = useRouter();
  const { user } = useMe();
  const [input, setInput] = useState("");
  // The filter in use; blank lists every account.
  const [filter, setFilter] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [messageIsError, setMessageIsError] = useState(false);

  const isSuperAdmin = user.role === "super_admin";
  const {
    data: users,
    isPending,
    isFetching,
    isError,
  } = useQuery({ ...userDirectoryQuery(filter), enabled: isSuperAdmin });
  const updateRole = useUpdateUserRole();

  useEffect(() => {
    if (!isSuperAdmin) {
      router.replace("/admin");
    }
  }, [isSuperAdmin, router]);

  if (!isSuperAdmin) return null;

  function applyFilter(next: string) {
    setMessage(null);
    setMessageIsError(false);
    setFilter(next);
  }

  function handleClear() {
    setInput("");
    applyFilter("");
  }

  async function handleRoleChange(userId: string, newRole: string) {
    setMessage(null);
    setMessageIsError(false);
    try {
      const updated = await updateRole.mutateAsync({ userId, role: newRole });
      setMessage(`Role updated to ${updated.role} successfully.`);
    } catch (err) {
      setMessage(parseApiError(err, "Failed to update role.").message);
      setMessageIsError(true);
    }
  }

  const searching = isFetching && filter !== "" && !users;

  return (
    <div className="space-y-5">
      <section>
        <h1 className="text-3xl font-bold tracking-tight">Manage User Roles</h1>
        <p className="text-sm text-muted-foreground">
          Every account, by Andrew ID from A to Z. Search to narrow the list.
        </p>
      </section>

      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          applyFilter(input.trim());
        }}
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Search by Andrew ID..."
          aria-label="Search by Andrew ID"
          className="flex-1 rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring"
        />
        <Button type="submit" disabled={searching}>
          {searching ? <Spinner /> : "Search"}
        </Button>
        {(filter || input) && (
          <Button type="button" variant="outline" onClick={handleClear}>
            Clear
          </Button>
        )}
      </form>

      {message && (
        <p
          role={messageIsError ? "alert" : "status"}
          className="text-sm text-muted-foreground"
        >
          {message}
        </p>
      )}

      {isPending && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner /> Loading accounts…
        </div>
      )}

      {isError && !users && (
        <p role="alert" className="text-sm text-muted-foreground">
          The user directory is unavailable.
        </p>
      )}

      {users && users.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {filter ? "No user found with that Andrew ID." : "No accounts yet."}
        </p>
      )}

      {users && users.length > 0 && (
        <>
          <p className="text-sm text-muted-foreground">
            {filter
              ? `${accountCount(users.length)} matching “${filter}”`
              : `All ${accountCount(users.length)}`}
          </p>
          <Card size="sm" className="!gap-0 !py-0">
            <CardContent className="!p-0">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-muted-foreground">
                    <th className="px-4 py-2 font-medium">Andrew ID</th>
                    <th className="px-4 py-2 font-medium">Username</th>
                    <th className="px-4 py-2 font-medium">Display Name</th>
                    <th className="px-4 py-2 font-medium">Role</th>
                    <th className="px-4 py-2 font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {users.map((u) => {
                    const pending =
                      updateRole.isPending &&
                      updateRole.variables?.userId === u.id;
                    return (
                      <tr key={u.id}>
                        <td className="px-4 py-2 font-mono text-xs">
                          {u.andrew_id}
                        </td>
                        <td className="px-4 py-2">{u.username ?? "—"}</td>
                        <td className="px-4 py-2">{u.display_name ?? "—"}</td>
                        <td className="px-4 py-2 capitalize">
                          {u.role.replace("_", " ")}
                        </td>
                        <td className="px-4 py-2">
                          {u.role === "super_admin" ? (
                            <span className="text-xs text-muted-foreground">
                              Super Admin
                            </span>
                          ) : u.role === "user" ? (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={pending}
                              onClick={() => handleRoleChange(u.id, "admin")}
                            >
                              {pending ? <Spinner /> : "Promote to Admin"}
                            </Button>
                          ) : (
                            <Button
                              size="sm"
                              variant="destructive"
                              disabled={pending}
                              onClick={() => handleRoleChange(u.id, "user")}
                            >
                              {pending ? <Spinner /> : "Demote to User"}
                            </Button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
