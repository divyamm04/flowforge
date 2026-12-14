"""The v1 node library."""

from typing import Literal, Self

from jsonschema import Draft202012Validator
from jsonschema.exceptions import SchemaError
from pydantic import Field, JsonValue, model_validator

from flowforge.nodes.base import Config, LLMConfig, define, multiline, out, port
from flowforge.schemas import NodeSettings

# Calls to models and the network fail transiently, so they retry by default.
NETWORK = NodeSettings(max_attempts=3, backoff_seconds=1.0, timeout_seconds=120)
# Embedding runs on the CPU, and the first run downloads the model.
LOCAL_MODEL = NodeSettings(timeout_seconds=600)


class TextInputConfig(Config):
    text: str = multiline("")


class FileUploadConfig(Config):
    file_id: str | None = Field(default=None, title="File", json_schema_extra={"x-widget": "file"})


class UrlFetchConfig(Config):
    url: str = ""


class ManualTriggerConfig(Config):
    payload: JsonValue = Field(default={}, json_schema_extra={"x-widget": "json"})


class LLMPromptConfig(LLMConfig):
    system_prompt: str = multiline("")
    prompt: str = multiline("{{input}}", "Each {{variable}} becomes an input port.")


# Local models run on this machine through fastembed; each downloads once on first use.
EmbeddingModel = Literal[
    "sentence-transformers/all-MiniLM-L6-v2",
    "BAAI/bge-small-en-v1.5",
    "BAAI/bge-base-en-v1.5",
    "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2",
]
COLLECTION_NAME = r"^[A-Za-z0-9_-]{1,64}$"


class EmbeddingsConfig(Config):
    model: EmbeddingModel = Field(
        default="sentence-transformers/all-MiniLM-L6-v2",
        description="Runs on this computer. The first run downloads the model (90-440 MB).",
    )


class ClassifierConfig(LLMConfig):
    temperature: float = Field(default=0, ge=0, le=2)
    labels: list[str] = Field(default=["yes", "no"], min_length=2)
    instructions: str = multiline("")


EMPTY_SCHEMA: JsonValue = {"type": "object", "properties": {}}


class ExtractorConfig(LLMConfig):
    temperature: float = Field(default=0, ge=0, le=2)
    output_schema: JsonValue = Field(default=EMPTY_SCHEMA, json_schema_extra={"x-widget": "json"})

    @model_validator(mode="after")
    def _schema_is_valid(self) -> Self:
        if not isinstance(self.output_schema, dict):
            raise ValueError("Output schema must be a JSON Schema object")
        try:
            Draft202012Validator.check_schema(self.output_schema)
        except SchemaError as e:
            raise ValueError(f"Output schema is not a valid JSON Schema: {e.message}") from None
        return self


class TextSplitterConfig(Config):
    chunk_size: int = Field(default=800, ge=50, le=8000)
    chunk_overlap: int = Field(default=100, ge=0, le=4000)

    @model_validator(mode="after")
    def _overlap_fits(self) -> Self:
        if self.chunk_overlap >= self.chunk_size:
            raise ValueError("Chunk overlap must be smaller than chunk size")
        return self


class VectorUpsertConfig(Config):
    collection: str = Field(
        default="default",
        pattern=COLLECTION_NAME,
        description="Letters, digits, - and _. Storing the same text again replaces it.",
    )


class VectorSearchConfig(Config):
    collection: str = Field(
        default="default",
        pattern=COLLECTION_NAME,
        description="Used when nothing is connected to the collection input.",
    )
    model: EmbeddingModel = Field(
        default="sentence-transformers/all-MiniLM-L6-v2",
        description="Must be the model the collection was built with.",
    )
    top_k: int = Field(default=4, ge=1, le=50, title="Results to return")


class MergeConfig(Config):
    mode: Literal["list", "concat"] = "list"
    separator: str = "\n\n"


class TemplateConfig(Config):
    template: str = multiline("{{value}}", "Each {{variable}} becomes an input port.")


class JsonPathConfig(Config):
    path: str = Field(default="$", description="For example $.items[0].title")


class IfElseConfig(Config):
    operator: Literal["equals", "not_equals", "contains", "greater_than", "less_than", "truthy"] = (
        "equals"
    )
    compare_to: str = ""


class LoopConfig(Config):
    concurrency: int = Field(default=3, ge=1, le=10)


class HttpRequestConfig(Config):
    method: Literal["GET", "POST", "PUT", "PATCH", "DELETE"] = "GET"
    url: str = ""
    headers: dict[str, str] = {}


class TextOutputConfig(Config):
    render_markdown: bool = True


class JsonOutputConfig(Config):
    pass


class WebhookConfig(Config):
    url: str = ""


TEXT_IN = port("text", "text")

# fmt: off
NODE_TYPES = [
    define("text_input", "input", "Text Input", "A fixed piece of text", "Type",
           TextInputConfig, outputs=[out("text", "text")]),
    define("file_upload", "input", "File Upload", "Extract text from PDF, TXT, MD or DOCX",
           "FileUp", FileUploadConfig, outputs=[out("text", "text"), out("file", "file")]),
    define("url_fetch", "input", "URL Fetch", "Fetch a web page as clean text", "Globe",
           UrlFetchConfig, inputs=[port("url", "text", label="URL", required=False)],
           outputs=[out("text", "text")], settings=NETWORK),
    define("manual_trigger", "input", "Manual Trigger", "Start a run with a JSON payload", "Play",
           ManualTriggerConfig, outputs=[out("payload", "json")]),
    define("llm", "ai", "LLM Prompt", "Prompt a model and stream its reply", "MessageSquareText",
           LLMPromptConfig, outputs=[out("text", "text")], dynamic_inputs_from="prompt",
           settings=NETWORK),
    define("embeddings", "ai", "Embeddings", "Turn documents into vectors", "Waypoints",
           EmbeddingsConfig, inputs=[port("documents", "document[]")],
           outputs=[out("embeddings", "embedding[]")], settings=LOCAL_MODEL),
    define("classifier", "ai", "Classifier", "Pick one label for a text", "Tags",
           ClassifierConfig, inputs=[TEXT_IN], outputs=[out("label", "text")], settings=NETWORK),
    define("extractor", "ai", "Structured Extractor", "Extract JSON matching a schema", "Braces",
           ExtractorConfig, inputs=[TEXT_IN], outputs=[out("data", "json")], settings=NETWORK),
    define("text_splitter", "data", "Text Splitter", "Split text into overlapping chunks",
           "Scissors", TextSplitterConfig, inputs=[TEXT_IN],
           outputs=[out("documents", "document[]")]),
    define("vector_upsert", "data", "Vector Upsert", "Store documents with their vectors",
           "DatabaseZap", VectorUpsertConfig,
           inputs=[port("documents", "document[]"), port("embeddings", "embedding[]")],
           outputs=[out("collection", "collection")], cacheable=False),
    define("vector_search", "data", "Vector Search", "Find the closest documents to a query",
           "Search", VectorSearchConfig,
           inputs=[port("query", "text"), port("collection", "collection", required=False)],
           outputs=[out("documents", "document[]"), out("context", "text")],
           settings=LOCAL_MODEL),
    define("merge", "data", "Merge", "Combine several values into one", "Merge", MergeConfig,
           inputs=[port("values", "any", multiple=True)],
           outputs=[out("list", "json"), out("text", "text")]),
    define("template", "data", "Template", "Format values into text", "TextCursorInput",
           TemplateConfig, outputs=[out("text", "text")], dynamic_inputs_from="template"),
    define("json_path", "data", "JSON Path", "Pick one field out of JSON", "ListTree",
           JsonPathConfig, inputs=[port("json", "json", label="JSON")],
           outputs=[out("value", "any")]),
    define("if_else", "logic", "If / Else", "Send a value down one of two branches", "Split",
           IfElseConfig, inputs=[port("value", "any"), port("condition", "any", required=False)],
           outputs=[out("true", "any"), out("false", "any")]),
    define("loop", "logic", "Loop", "Run a subgraph for each item in a list", "Repeat",
           LoopConfig,
           inputs=[port("items", "json"),
                   port("result", "any", label="Result per item", inner=True)],
           outputs=[out("results", "json"), out("item", "any", "Each item", inner=True)],
           container=True),
    define("http_request", "tool", "HTTP Request", "Call an HTTP API", "Send", HttpRequestConfig,
           inputs=[port("body", "json", required=False)],
           outputs=[out("body", "any"), out("status", "number")], settings=NETWORK,
           cacheable=False),
    define("text_output", "output", "Text Output", "Show text or rendered markdown", "FileText",
           TextOutputConfig, inputs=[TEXT_IN]),
    define("json_output", "output", "JSON Output", "Show a JSON result", "FileJson",
           JsonOutputConfig, inputs=[port("json", "json", label="JSON")]),
    define("webhook", "output", "Webhook", "POST a result to a URL", "Webhook", WebhookConfig,
           inputs=[port("payload", "any")], settings=NETWORK, cacheable=False),
]
# fmt: on
