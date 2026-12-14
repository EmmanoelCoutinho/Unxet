import { describe, expect, it } from "vitest";
import { isMetaImageUrl, onlyKnown, pickStoryInsights, pickStoryNavigation, storyImagePath } from "./instagramStories.ts";

describe("pickStoryInsights", () => {
  it("lê total_value e values", () => {
    const body = {
      data: [
        { name: "reach", total_value: { value: 120 } },
        { name: "views", values: [{ value: 180 }] },
        { name: "replies", total_value: { value: 3 } },
        { name: "impressions", total_value: { value: 999 } },
      ],
    };
    expect(pickStoryInsights(body)).toEqual({
      reach: 120,
      views: 180,
      replies: 3,
      shares: null,
      total_interactions: null,
      follows: null,
      profile_visits: null,
    });
  });

  it("valor estranho vira null", () => {
    const body = { data: [{ name: "reach", total_value: { value: "12" } }, { name: "views", total_value: { value: -1 } }] };
    expect(pickStoryInsights(body).reach).toBeNull();
    expect(pickStoryInsights(body).views).toBeNull();
    expect(pickStoryInsights(null).reach).toBeNull();
  });
});

describe("pickStoryNavigation", () => {
  it("separa avançar, voltar, sair e próximo perfil", () => {
    const body = {
      data: [
        {
          name: "navigation",
          total_value: {
            value: 60,
            breakdowns: [
              {
                dimension_keys: ["story_navigation_action_type"],
                results: [
                  { dimension_values: ["tap_forward"], value: 40 },
                  { dimension_values: ["TAP_BACK"], value: 5 },
                  { dimension_values: ["tap_exit"], value: 10 },
                  { dimension_values: ["swipe_forward"], value: 5 },
                ],
              },
            ],
          },
        },
      ],
    };
    expect(pickStoryNavigation(body)).toEqual({ taps_forward: 40, taps_back: 5, exits: 10, swipes_forward: 5 });
  });

  it("sem breakdown fica tudo null", () => {
    expect(pickStoryNavigation({ data: [{ name: "navigation", total_value: { value: 3 } }] })).toEqual({
      taps_forward: null,
      taps_back: null,
      exits: null,
      swipes_forward: null,
    });
  });
});

describe("storyImagePath", () => {
  it("fica na pasta da empresa", () => {
    expect(storyImagePath("abc", "123")).toBe("abc/instagram-stories/123.jpg");
  });
});

describe("onlyKnown", () => {
  it("tira os números que não vieram", () => {
    expect(onlyKnown({ reach: 10, views: null, replies: 0 })).toEqual({ reach: 10, replies: 0 });
  });
});

describe("isMetaImageUrl", () => {
  const graph = "https://graph.facebook.com/v21.0";
  it("aceita só https dos servidores da Meta", () => {
    expect(isMetaImageUrl("https://scontent-gru1-1.cdninstagram.com/v/a.jpg", graph)).toBe(true);
    expect(isMetaImageUrl("https://scontent.xx.fbcdn.net/v/a.jpg", graph)).toBe(true);
    expect(isMetaImageUrl("http://scontent.xx.fbcdn.net/v/a.jpg", graph)).toBe(false);
    expect(isMetaImageUrl("https://evil.com/fbcdn.net.jpg", graph)).toBe(false);
    expect(isMetaImageUrl("http://169.254.169.254/latest", graph)).toBe(false);
    expect(isMetaImageUrl("nada", graph)).toBe(false);
  });
  it("no teste local (Meta falsa) aceita o endereço dela", () => {
    expect(isMetaImageUrl("http://host.docker.internal:8788/story.jpg", "http://host.docker.internal:8788/v21.0")).toBe(true);
  });
});
