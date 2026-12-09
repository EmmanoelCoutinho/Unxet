import { describe, expect, it } from "vitest";
import {
  MAX_PHOTOS,
  addPhotos,
  attributesToForm,
  checkPhoto,
  formatPrice,
  maskPriceInput,
  productMessages,
  movePhoto,
  productPhotoPath,
  searchWords,
  validateProduct,
  type PhotoDraft,
} from "./catalog";
import { normalizeAttributes } from "../../../../supabase/functions/_shared/catalogSegments";

const file = (name: string, type: string, size = 1000) => {
  const f = new File(["x"], name, { type });
  Object.defineProperty(f, "size", { value: size });
  return f;
};

const draft = (key: string): PhotoDraft => ({ key, path: `c/products/${key}.jpg`, file: null, previewUrl: null });

describe("checkPhoto", () => {
  it("aceita JPG e PNG até 5 MB", () => {
    expect(checkPhoto(file("a.jpg", "image/jpeg"))).toBeNull();
    expect(checkPhoto(file("a.png", "image/png", 5 * 1024 * 1024))).toBeNull();
  });

  it("recusa outros formatos, vazio e grande demais", () => {
    expect(checkPhoto(file("a.webp", "image/webp"))).toMatch(/JPG ou PNG/);
    // O tipo do arquivo vale mais que a extensão
    expect(checkPhoto(file("a.jpg", "image/svg+xml"))).toMatch(/JPG ou PNG/);
    expect(checkPhoto(file("a.jpg", "image/jpeg", 0))).toMatch(/vazi/);
    expect(checkPhoto(file("a.jpg", "image/jpeg", 5 * 1024 * 1024 + 1))).toMatch(/5 MB/);
  });
});

describe("addPhotos", () => {
  const make = (f: File): PhotoDraft => ({ key: f.name, path: null, file: f, previewUrl: null });

  it("guarda no máximo 10 e avisa quantas ficaram de fora", () => {
    const current = Array.from({ length: MAX_PHOTOS - 1 }, (_, i) => draft(String(i)));
    const res = addPhotos(current, [file("a.jpg", "image/jpeg"), file("b.jpg", "image/jpeg")], make);
    expect(MAX_PHOTOS).toBe(10);
    expect(res.photos).toHaveLength(10);
    expect(res.errors).toEqual(["Cada produto pode ter até 10 fotos. 1 foto ficou de fora."]);
  });

  it("foto recusada não impede as outras nem ocupa vaga", () => {
    const res = addPhotos([], [file("ruim.gif", "image/gif"), file("boa.png", "image/png")], make);
    expect(res.photos.map((p) => p.key)).toEqual(["boa.png"]);
    expect(res.errors[0]).toContain("ruim.gif");
  });
});

describe("movePhoto", () => {
  const list = ["a", "b", "c"].map(draft);
  const keys = (photos: PhotoDraft[]) => photos.map((p) => p.key).join("");

  it("troca a ordem sem mexer na lista original", () => {
    expect(keys(movePhoto(list, 2, 0))).toBe("cab");
    expect(keys(movePhoto(list, 0, 1))).toBe("bac");
    expect(keys(list)).toBe("abc");
  });

  it("posição fora da lista não muda nada", () => {
    expect(keys(movePhoto(list, 0, -1))).toBe("abc");
    expect(keys(movePhoto(list, 2, 3))).toBe("abc");
  });
});

describe("validateProduct", () => {
  const base = { name: "Camiseta", price: "49,90", description: "" };

  it("devolve os valores prontos para salvar", () => {
    expect(validateProduct({ ...base, name: "  Camiseta " })).toEqual({
      ok: true,
      value: { name: "Camiseta", price: 49.9, description: null },
    });
    expect(validateProduct({ ...base, price: "", description: " Azul " })).toMatchObject({
      value: { price: null, description: "Azul" },
    });
    expect(validateProduct({ ...base, price: "R$ 1.299,90" })).toMatchObject({ value: { price: 1299.9 } });
  });

  it("recusa nome vazio e preço inválido", () => {
    expect(validateProduct({ ...base, name: "  " }).ok).toBe(false);
    for (const price of ["abc", "-5", "99999999999", "Infinity"]) {
      expect(validateProduct({ ...base, price }).ok).toBe(false);
    }
  });
});

describe("maskPriceInput", () => {
  it("só aceita números e preenche os centavos da direita para a esquerda", () => {
    expect(maskPriceInput("")).toBe("");
    expect(maskPriceInput("5")).toBe("R$ 0,05");
    expect(maskPriceInput("4990")).toBe("R$ 49,90");
    expect(maskPriceInput("abc129990xyz")).toBe("R$ 1.299,90");
    expect(maskPriceInput("R$ 1.299,905")).toBe("R$ 12.999,05");
  });

  it("apagar tudo deixa sob consulta; zeros à esquerda somem", () => {
    expect(maskPriceInput("R$ 0,0")).toBe("");
    expect(maskPriceInput("R$ 0,00")).toBe("R$ 0,00");
    expect(maskPriceInput("000150")).toBe("R$ 1,50");
  });

  it("valor guardado vira texto mascarado e volta igual", () => {
    for (const value of [0, 1.5, 49.9, 1299.9, 1234567.89]) {
      const masked = maskPriceInput(value.toFixed(2));
      expect(validateProduct({ name: "x", price: masked, description: "" })).toMatchObject({ value: { price: value } });
    }
  });

  it("não passa do tamanho do banco", () => {
    expect(maskPriceInput("9".repeat(20))).toBe("R$ 9.999.999.999,99");
  });
});

describe("attributesToForm", () => {
  it("valores do banco viram texto do formulário e voltam iguais ao salvar", () => {
    const saved = { negocio: "venda", quartos: 3, area_util: 85.5, condominio: 1250.9, cep: "13010000", caracteristicas: ["piscina"], ano: 2020 };
    const form = attributesToForm("real_estate", saved);
    expect(form).toMatchObject({ quartos: "3", area_util: "85,5", condominio: "R$ 1.250,90", cep: "13010-000", ano: 2020 });
    expect(normalizeAttributes("real_estate", form, { keepOtherSegments: true })).toEqual(saved);
  });
});

describe("productMessages", () => {
  const url = (path: string) => `https://x/${path}`;
  const product = { name: "*Boné*", price: 49.9, description: "Preto", photos: ["c/products/a.jpg", "c/products/b.png"] };

  it("fotos em ordem, legenda (nome, preço e descrição) na primeira", () => {
    expect(productMessages(product, { captionsSupported: true, photoUrl: url })).toEqual([
      { type: "image", mediaUrl: "https://x/c/products/a.jpg", mediaMimeType: "image/jpeg", text: "*Boné*\nR$ 49,90\n\nPreto" },
      { type: "image", mediaUrl: "https://x/c/products/b.png", mediaMimeType: "image/png" },
    ]);
  });

  it("imóvel: preço por mês e os campos do segmento na legenda", () => {
    const apto = { ...product, name: "Apto", price: 2500, description: null, attributes: { negocio: "aluguel", tipo: "apartamento", quartos: 2 } };
    const [first] = productMessages(apto, { captionsSupported: true, photoUrl: url, segment: "real_estate" });
    expect(first.text?.split(String.fromCharCode(10))).toEqual(["*Apto*", "R$ 2.500,00/mês", "Apartamento · 2 quartos", "Negócio: Aluguel"]);
  });

  it("canal sem legenda: fotos e depois o texto", () => {
    const list = productMessages(product, { captionsSupported: false, photoUrl: url });
    expect(list.map((m) => m.type)).toEqual(["image", "image", "text"]);
    expect(list[0]).not.toHaveProperty("text");
  });

  it("sem foto vai só o texto; sem preço, sob consulta", () => {
    expect(productMessages({ ...product, price: null, description: null, photos: [] }, { captionsSupported: true, photoUrl: url })).toEqual([
      { type: "text", text: "*Boné*\nSob consulta" },
    ]);
  });
});

describe("textos", () => {
  it("preço em reais ou sob consulta", () => {
    expect(formatPrice(null)).toBe("Sob consulta");
    expect(formatPrice(1299.9).replace(/\s/g, " ")).toBe("R$ 1.299,90");
  });

  it("busca sem acento nem curinga", () => {
    expect(searchWords(" Água 100%_ ")).toEqual(["agua", "100"]);
    expect(searchWords("")).toEqual([]);
  });

  it("caminho na pasta de produtos, com a extensão do tipo real", () => {
    expect(productPhotoPath("clinica", file("foto açaí.JPG", "image/jpeg"))).toMatch(
      /^clinica\/products\/[A-Za-z0-9_-]+\.jpg$/,
    );
    expect(productPhotoPath("clinica", file("x.jpg", "image/png"))).toMatch(/\.png$/);
  });
});
