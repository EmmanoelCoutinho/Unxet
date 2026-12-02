import { describe, expect, it } from "vitest";
import {
  MAX_PHOTOS,
  addPhotos,
  checkPhoto,
  formatPrice,
  movePhoto,
  productPhotoPath,
  searchWords,
  validateProduct,
  type PhotoDraft,
} from "./catalog";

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
