import { asShow } from "@/lib/licensing/user-state";
import UsersList from "./users-list";

export default async function UsersPage({ searchParams }: PageProps<"/admin/users">) {
  const { app, show } = await searchParams, start = { app: typeof app === "string" ? app : "", show: asShow(show) };
  return <UsersList key={`${start.app} ${start.show}`} start={start} />;
}
