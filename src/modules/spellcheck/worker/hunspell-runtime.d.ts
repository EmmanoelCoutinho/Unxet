// Runtime do Hunspell em WebAssembly (emscripten, MODULARIZE + SINGLE_FILE).
// Recebe o objeto Module, preenche as funções nele e chama onRuntimeInitialized.
declare module "hunspell-asm/dist/esm/lib/browser/hunspell.js" {
  const createRuntime: (module: object) => unknown;
  export default createRuntime;
}
