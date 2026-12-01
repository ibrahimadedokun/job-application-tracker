import { defineConfig } from "vite";
export default defineConfig({
  base: "/interop/",
  build: {
    outDir: "Client/wwwroot/interop",
    emptyOutDir: true,
    rollupOptions: {
      input: "Browser/bridge.js",
      preserveEntrySignatures: "strict",
      output: {
        entryFileNames: "bridge.js",
        chunkFileNames: "[name]-[hash].js",
        assetFileNames: (asset) =>
          asset.names?.some((name) => name.endsWith(".css"))
            ? "fonts.css"
            : "[name]-[hash][extname]",
      },
    },
  },
});
