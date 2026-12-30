import { notFound } from "next/navigation";
import { PrintButton } from "@/components/ActionForm";
import { college, showDate } from "@/components/ui";
import { openDocument } from "@/lib/documents";
import { load, pageId, requireUser } from "@/lib/session";

export default async function PrintDocument({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const id = pageId((await params).id);
  const { doc, approved } = await load(() => openDocument(user, id));
  if (!approved) notFound(); // drafts can never be printed as final
  return (<><title>{doc.title}</title><div className="tools"><PrintButton /></div>
    <article className="sheet"><header><h1>{college()}</h1><p>{doc.title}</p></header>
      <p className="body">{approved.body}</p><p className="sign">{approved.approver}<br />Mentor<br />Approved on {showDate(approved.approved_at)}</p></article></>);
}
