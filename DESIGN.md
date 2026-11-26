# Design

FlowForge is a developer tool used for long sessions, so it is dark first on a cool graphite
neutral. The light theme uses the same CSS variables (`[data-theme="light"]` in `globals.css`), and
the choice is stored per browser.

- **Accent:** ember orange, for the primary action, selection and focus only.
- **Category colors** appear on node icons and the minimap. **Port colors** encode data types;
  the type is also in the port's tooltip, and rejections are explained in words.
- **Type:** IBM Plex Sans, which comes from engineering documentation and stays legible at 12px.
  IBM Plex Mono for JSON fields and keyboard keys.
- **Dot grid:** gives a spatial reference while panning. It appears on canvases only.
- **Elevation:** borders, with shadow only on things that float (toasts, dialogs, hovered nodes).
- **Containers:** a Loop has a dashed border, because its body is a region you drop nodes into.
  Frames are fainter still, because they only label a group.

## Motion

- **Editor:** one-off feedback only: nodes scale in, ports pop on connect and shake on rejection,
  the settings panel springs in, auto-layout glides nodes to their places. Loops are reserved for
  nodes that are actually running (Phase 3).
- **Landing page:** the one place for showpiece effects, because it is seen once and has no work
  to protect. Each effect has a job: the forge-coloured gradient sets the mood behind the
  headline; the liquid-metal mark is the brand; the glass nav refracts the gradient beneath it;
  Vanta's net of connected points sits behind the section about running graphs.
- **Reduced motion:** every animation stops or becomes a still: static gradient, plain mark, no
  smooth scrolling, no reveals, numbers shown at their final value.
