export const VERSION = "1.14.22-Orange-CSS";
// Release codename ("Orange"), used to name the RAG assistant. Kept as its own
// export because RagAiView reads it at module scope — dropping it silently named
// the assistant `undefined`.
export const VERSION_CODENAME = VERSION.split("-")[1] || "Orange";
