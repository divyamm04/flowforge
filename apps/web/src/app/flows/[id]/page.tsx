import { EditorPage } from "@/features/editor/editor-page";

export default async function FlowPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <EditorPage key={id} flowId={id} />;
}
