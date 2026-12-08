import { describe, expect, it } from "vitest";
import { contactDisplayName, getInitials } from "./contactLabels";

describe("cliente sem nome na carteira", () => {
  it("getInitials aceita nome nulo", () => {
    expect(getInitials(null)).toBe("");
    expect(getInitials(undefined)).toBe("");
    expect(getInitials("Maria Souza")).toBe("MS");
  });

  it("mostra o telefone quando não há nome", () => {
    expect(contactDisplayName({ name: null, phone: "5561921232600" })).toBe("+55 (61) 92123-2600");
    expect(contactDisplayName({ name: "Maria", phone: "5561921232600" })).toBe("Maria");
    expect(contactDisplayName({ name: null, phone: null })).toBe("Sem nome");
  });
});
