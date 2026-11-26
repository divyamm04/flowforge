declare module "vanta/dist/vanta.net.min" {
  interface VantaEffect {
    destroy: () => void;
    setOptions: (options: Record<string, unknown>) => void;
    resize: () => void;
  }
  const NET: (options: Record<string, unknown>) => VantaEffect;
  export default NET;
}
