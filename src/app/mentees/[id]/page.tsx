import { pageId, requireUser } from "@/lib/session";
import { MenteeFile } from "./file";

export default async function MenteePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ year?: string }> }) {
  const user = await requireUser();
  const id = pageId((await params).id);
  return <MenteeFile user={user} id={id} year={(await searchParams).year} base={`/mentees/${id}`} />;
}
