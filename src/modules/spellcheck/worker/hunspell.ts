// Liga o Hunspell compilado em WebAssembly (do pacote hunspell-asm) direto,
// sem o loadModule do pacote: o build ESM dele chama um namespace como função
// (nanoid e o próprio runtime) e quebra no navegador depois do bundle.
// O arquivo do runtime é CommonJS com o .wasm embutido (SINGLE_FILE).
import createRuntime from "hunspell-asm/dist/esm/lib/browser/hunspell.js";

type Ptr = number;

type HunspellRuntime = {
  cwrap: (name: string, returns: "number" | null, args: string[]) => (...args: number[]) => number;
  FS: {
    mkdir: (path: string) => void;
    writeFile: (path: string, data: Uint8Array) => void;
  };
  allocateUTF8: (value: string) => Ptr;
  UTF8ToString: (ptr: Ptr) => string;
  getValue: (ptr: Ptr, type: "*") => Ptr;
  _malloc: (size: number) => Ptr;
  _free: (ptr: Ptr) => void;
  onRuntimeInitialized?: () => void;
  onAbort?: (reason: unknown) => void;
};

export type Hunspell = {
  spell: (word: string) => boolean;
  suggest: (word: string) => string[];
};

const START_TIMEOUT_MS = 15_000;

// Devolve o runtime embrulhado: o emscripten põe um `then` no Module, e
// resolver uma Promise com ele direto entra em laço infinito.
function startRuntime(): Promise<{ runtime: HunspellRuntime }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Hunspell não iniciou a tempo")), START_TIMEOUT_MS);
    // O runtime usa este mesmo objeto como Module e preenche as funções nele
    const module = {
      onRuntimeInitialized: () => {
        clearTimeout(timer);
        resolve({ runtime: module as unknown as HunspellRuntime });
      },
      onAbort: (reason: unknown) => {
        clearTimeout(timer);
        reject(reason instanceof Error ? reason : new Error(String(reason)));
      },
    };
    createRuntime(module);
  });
}

/** Cria um Hunspell com o dicionário dado (conteúdo dos arquivos .aff e .dic). */
export async function createHunspell(aff: Uint8Array, dic: Uint8Array): Promise<Hunspell> {
  const { runtime } = await startRuntime();
  const { cwrap, FS, allocateUTF8, UTF8ToString, getValue, _malloc, _free } = runtime;

  const create = cwrap("Hunspell_create", "number", ["number", "number"]);
  const spell = cwrap("Hunspell_spell", "number", ["number", "number"]);
  const suggest = cwrap("Hunspell_suggest", "number", ["number", "number", "number"]);
  const freeList = cwrap("Hunspell_free_list", null, ["number", "number", "number"]);

  FS.mkdir("/dict");
  FS.writeFile("/dict/pt-BR.aff", aff);
  FS.writeFile("/dict/pt-BR.dic", dic);
  const handle = create(allocateUTF8("/dict/pt-BR.aff"), allocateUTF8("/dict/pt-BR.dic"));
  if (!handle) throw new Error("Hunspell não abriu o dicionário");

  const withWord = <T>(word: string, run: (ptr: Ptr) => T): T => {
    const ptr = allocateUTF8(word.normalize("NFC"));
    try {
      return run(ptr);
    } finally {
      _free(ptr);
    }
  };

  return {
    spell: (word) => withWord(word, (ptr) => spell(handle, ptr) !== 0),
    suggest: (word) =>
      withWord(word, (ptr) => {
        const listPtr = _malloc(4);
        try {
          const count = suggest(handle, listPtr, ptr);
          const items = getValue(listPtr, "*");
          const result: string[] = [];
          for (let i = 0; i < count; i++) result.push(UTF8ToString(getValue(items + i * 4, "*")));
          if (count > 0) freeList(handle, listPtr, count);
          return result;
        } finally {
          _free(listPtr);
        }
      }),
  };
}
