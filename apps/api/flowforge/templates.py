"""Ready-made flows. Each is a template anyone can start from, and is seeded as a read-only example
that visitors can open and preview without signing in."""

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from flowforge.schemas import FlowDocument

LLMChoice = dict[str, str]
# Used when no provider is set up yet. A model Groq still serves: retired ones fail every run.
DEFAULT_LLM: LLMChoice = {"provider": "groq", "model": "openai/gpt-oss-20b"}


def _node(
    node_id: str, type_: str, x: float, y: float, parent: str | None = None, **config: Any
) -> dict[str, Any]:
    return {
        "id": node_id,
        "type": type_,
        "position": {"x": x, "y": y},
        "config": config,
        "parentId": parent,
    }


def _edge(source: str, source_port: str, target: str, target_port: str) -> dict[str, Any]:
    return {
        "id": f"{source}.{source_port}-{target}.{target_port}",
        "source": source,
        "sourcePort": source_port,
        "target": target,
        "targetPort": target_port,
    }


def chat_with_pdf(llm: LLMChoice) -> dict[str, Any]:
    return {
        "name": "Chat with PDF",
        "description": "Ask questions about a document. Pick a file in the File Upload node.",
        "nodes": [
            _node("file", "file_upload", 0, 0),
            _node("split", "text_splitter", 300, 0, chunkSize=800, chunkOverlap=100),
            _node("embed", "embeddings", 600, 0),
            _node("store", "vector_upsert", 900, 0, collection="chat-with-pdf"),
            _node("question", "text_input", 600, 260, text="What is this document about?"),
            _node("search", "vector_search", 1200, 160, topK=4),
            _node(
                "answer",
                "llm",
                1500,
                120,
                **llm,
                systemPrompt="Answer only from the context. Say so if the answer is not there.",
                prompt="Context:\n{{context}}\n\nQuestion: {{question}}",
            ),
            _node("out", "text_output", 1800, 140),
        ],
        "edges": [
            _edge("file", "text", "split", "text"),
            _edge("split", "documents", "embed", "documents"),
            _edge("split", "documents", "store", "documents"),
            _edge("embed", "embeddings", "store", "embeddings"),
            _edge("store", "collection", "search", "collection"),
            _edge("question", "text", "search", "query"),
            _edge("search", "context", "answer", "context"),
            _edge("question", "text", "answer", "question"),
            _edge("answer", "text", "out", "text"),
        ],
    }


SKILLS_SCHEMA = {
    "type": "object",
    "properties": {"skills": {"type": "array", "items": {"type": "string"}}},
    "required": ["skills"],
}


# A made-up resume, so the example runs before anyone pastes their own.
SAMPLE_RESUME = """Asha Rao, B.Tech Information Technology, 3rd year
- Built a library management web app with Flask and SQLite used by 40 classmates
- Wrote a Python script that cleans attendance spreadsheets, saving the class rep an hour a week
- Containerised a group project with Docker so everyone ran the same setup
- Wrote unit tests for a REST API with pytest"""


def resume_tailor(llm: LLMChoice) -> dict[str, Any]:
    return {
        "name": "Resume Tailor",
        "description": (
            "Rewrite resume bullets for a job, truthfully. Paste your resume into the Resume node,"
            " or swap it for a File Upload node."
        ),
        "nodes": [
            _node(
                "job",
                "text_input",
                0,
                0,
                text=(
                    "Backend Engineering Intern. Python, FastAPI, PostgreSQL, Docker. "
                    "You will build APIs, write tests and improve performance."
                ),
            ),
            _node("resume", "text_input", 0, 260, text=SAMPLE_RESUME),
            _node("skills", "extractor", 320, 0, **llm, outputSchema=SKILLS_SCHEMA),
            _node(
                "tailor",
                "llm",
                660,
                120,
                **llm,
                systemPrompt="Never invent experience. Only reword what the resume says.",
                prompt=(
                    "Rewrite these resume bullets to highlight these skills where they are "
                    "true: {{skills}}\n\nResume:\n{{resume}}"
                ),
            ),
            _node("out", "text_output", 1000, 140),
        ],
        "edges": [
            _edge("job", "text", "skills", "text"),
            _edge("skills", "data", "tailor", "skills"),
            _edge("resume", "text", "tailor", "resume"),
            _edge("tailor", "text", "out", "text"),
        ],
    }


def web_summarizer(llm: LLMChoice) -> dict[str, Any]:
    return {
        "name": "Web Page Summarizer",
        "description": "Fetch a page, summarise each part in parallel, then combine them.",
        "nodes": [
            _node(
                "page", "url_fetch", 0, 60, url="https://en.wikipedia.org/wiki/Topological_sorting"
            ),
            _node("split", "text_splitter", 300, 60, chunkSize=3000, chunkOverlap=200),
            {
                **_node("each", "loop", 600, 0, concurrency=3),
                "size": {"width": 760, "height": 300},
            },
            _node("chunk", "json_path", 150, 130, parent="each", path="$.text"),
            _node(
                "part",
                "llm",
                420,
                120,
                parent="each",
                **llm,
                prompt="Summarise in two sentences:\n{{chunk}}",
            ),
            _node(
                "final",
                "llm",
                1450,
                60,
                **llm,
                prompt="Combine these partial summaries into one short summary:\n{{parts}}",
            ),
            _node("out", "text_output", 1780, 80),
        ],
        "edges": [
            _edge("page", "text", "split", "text"),
            _edge("split", "documents", "each", "items"),
            _edge("each", "item", "chunk", "json"),
            _edge("chunk", "value", "part", "chunk"),
            _edge("part", "text", "each", "result"),
            _edge("each", "results", "final", "parts"),
            _edge("final", "text", "out", "text"),
        ],
    }


def support_triage(llm: LLMChoice) -> dict[str, Any]:
    return {
        "name": "Support Triage",
        "description": "Label an email, and draft a reply only when it is urgent.",
        "nodes": [
            _node(
                "email",
                "text_input",
                0,
                100,
                text="Our production dashboard has been down for an hour and customers are angry.",
            ),
            _node("label", "classifier", 300, 0, **llm, labels=["urgent", "normal", "spam"]),
            _node("urgent", "if_else", 620, 80, operator="equals", compareTo="urgent"),
            _node(
                "draft",
                "llm",
                940,
                0,
                **llm,
                prompt="Draft a short, calm reply that says we are on it:\n{{email}}",
            ),
            _node("reply", "text_output", 1260, 20),
            _node("queue", "template", 940, 260, template="Queued for the normal inbox: {{email}}"),
            _node("queued", "text_output", 1260, 280),
        ],
        "edges": [
            _edge("email", "text", "label", "text"),
            _edge("email", "text", "urgent", "value"),
            _edge("label", "label", "urgent", "condition"),
            _edge("urgent", "true", "draft", "email"),
            _edge("draft", "text", "reply", "text"),
            _edge("urgent", "false", "queue", "email"),
            _edge("queue", "text", "queued", "text"),
        ],
    }


def stress_test(llm: LLMChoice) -> dict[str, Any]:
    rows, cols = 10, 10
    nodes: list[dict[str, Any]] = []
    edges: list[dict[str, Any]] = []

    def nid(r: int, c: int) -> str:
        return f"n{r}_{c}"

    for r in range(rows):
        for c in range(cols):
            x, y = c * 300, r * 260
            if c == 0:
                nodes.append(_node(nid(r, c), "text_input", x, y, text=f"Row {r + 1}"))
            elif c == cols - 1:
                nodes.append(_node(nid(r, c), "text_output", x, y))
            else:
                tpl = "{{a}}" if r == 0 else "{{a}} {{b}}"
                nodes.append(_node(nid(r, c), "template", x, y, template=tpl))
            if c > 0:
                edges.append(
                    _edge(nid(r, c - 1), "text", nid(r, c), "text" if c == cols - 1 else "a")
                )
            if r > 0 and 0 < c < cols - 1:
                edges.append(_edge(nid(r - 1, c - 1), "text", nid(r, c), "b"))
    return {
        "name": "Stress Test (100 nodes)",
        "description": "Preview a run (Ctrl+K) to animate 100 nodes without calling any model.",
        "nodes": nodes,
        "edges": edges,
        "viewport": {"x": 0, "y": 0, "zoom": 0.4},
    }


@dataclass(frozen=True)
class Template:
    id: str
    build: Callable[[LLMChoice], dict[str, Any]]
    example: bool = True

    def document(self, llm: LLMChoice = DEFAULT_LLM) -> FlowDocument:
        return FlowDocument.model_validate(self.build(llm))


TEMPLATES = [
    Template("chat-with-pdf", chat_with_pdf),
    Template("resume-tailor", resume_tailor),
    Template("web-summarizer", web_summarizer),
    Template("support-triage", support_triage),
    Template("stress-test", stress_test, example=False),
]
BY_ID = {t.id: t for t in TEMPLATES}
