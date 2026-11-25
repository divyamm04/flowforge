# Design

FlowForge is a developer tool used for long sessions, so it is dark first on a cool graphite
neutral. A light theme follows in 1b through the same CSS variables.

- **Accent:** ember orange, for the primary action, selection and focus only.
- **Category colors** appear on node icons and the minimap. **Port colors** encode data types;
  the type is also in the port's tooltip, and rejections are explained in words.
- **Type:** IBM Plex Sans, which comes from engineering documentation and stays legible at 12px.
- **Dot grid:** gives a spatial reference while panning. It appears on the canvas only.
- **Elevation:** borders, with shadow only on things that float (toasts, dialogs).
- **Motion:** one-off feedback (node enters, port pops or shakes). Loops are reserved for nodes
  that are actually running.
