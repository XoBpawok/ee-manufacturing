import { describe, expect, it } from "vitest";
import { normalizeGameData, type RawBundle } from "./normalize";

const raw: RawBundle = {
  blueprints: {
    blueprints: [
      {
        blueprint_type_id: 60701000201,
        product_type_id: 10701000201,
        icon_id: 10701000411,
        category_id: 1000,
        group_id: 1000070,
        output_num: 1,
        base_money: 2500000000,
        base_time: 2400000,
        material_amend_att: 1224,
        facility_buff_type: 2,
        groups: [
          {
            key: "component",
            materials: [
              { type_id: 27011000000, icon_id: 27011000000, base_qty: 5 },
              { type_id: 99, icon_id: 99, base_qty: 2 },
            ],
          },
        ],
      },
      {
        blueprint_type_id: 67011000000,
        product_type_id: 27011000000,
        icon_id: 27011000000,
        category_id: 1200,
        group_id: 1200050,
        output_num: 1,
        base_money: 1000,
        base_time: 60,
        material_amend_att: 1220,
        groups: [{ key: "minerals", materials: [{ type_id: 41000000000, icon_id: 41000000000, base_qty: 100 }] }],
      },
      {
        blueprint_type_id: 63203000000,
        product_type_id: 23203000000,
        icon_id: 1,
        category_id: 1200,
        group_id: 1,
        output_num: 10,
        base_money: 5,
        base_time: 6,
        material_amend_att: 1200,
        groups: [],
      },
    ],
  },
  reRecipes: {
    recipes: [
      {
        product_type_id: 60701000201,
        icon_id: 60701000201,
        category_id: 1701,
        group_id: 1700008,
        relic_type_id: 44030000011,
        relic_num: 64,
        modules: [],
        components: [],
        datacores: [
          { type_id: 27021000016, num: 100, icon_id: 27021000016 },
          { type_id: 27021000010, num: 100, icon_id: 27000000012 },
        ],
        pass_rate: 0.4,
        channel: "blueprint",
        output_num: 1,
        base_money: 10000000,
        base_time: 72000,
        rate_amend_att: 1380,
      },
    ],
  },
  skills: {
    material_floor: 75,
    by_material_attr: {
      "1224": {
        material_base: 150,
        skills: [
          {
            skill_id: 49510000032,
            material_reduction_per_level: [4, 8, 12, 16, 20],
            time_fraction_per_level: [0, -0.05, -0.1, -0.15, -0.2],
          },
          {
            skill_id: 49599999999,
            material_reduction_per_level: [1, 2, 3, 4, 5],
            time_fraction_per_level: [0, 0, 0, 0, 0],
          },
        ],
      },
      "1220": {
        material_base: 150,
        skills: [
          {
            skill_id: 49510000032,
            material_reduction_per_level: [4, 8, 12, 16, 20],
            time_fraction_per_level: [0, -0.05, -0.1, -0.15, -0.2],
          },
        ],
      },
    },
  },
  reSkills: {
    by_rate_attr: {
      "1380": {
        skills: [
          {
            skill_id: 49720000001,
            tier: "basic",
            rate_per_level: [0, 12, 24, 36, 50],
            time_fraction_per_level: [-0.05, -0.1, -0.15, -0.2, -0.25],
          },
          {
            skill_id: 49720000002,
            tier: "advanced",
            rate_per_level: [0, 0, 10, 20, 30],
            time_fraction_per_level: [-0.05, -0.1, -0.15, -0.2, -0.25],
          },
        ],
      },
    },
  },
  names: {
    items: {
      "49720000001": "SOE Invention",
      "49720000002": "Advanced SoE Invention",
      "10701000201": "Naglfar",
      "27011000000": "Capital Ship Maintenance Bay",
      "23203000000": "Calibration Kit",
      "41000000000": "Tritanium",
      "60701000201": "Naglfar Blueprint",
      "44030000011": "Minmatar Dreadnought Debris",
      "27021000016": "Datacore A",
      "27021000010": "Datacore B",
      "49510000032": "Dreadnought Manufacture",
    },
    categories: { "1000": "Ships", "1200": "Materials", "1701": "Ship Blueprints" },
    groups: { "1000070": "Dreadnoughts", "1200050": "Capital Ship Components", "1700008": "Dreadnought Blueprints" },
    species: { component: "Components", minerals: "Mineral" },
  },
  items: { "10701000201": { icon_id: 10701000411 }, "41000000000": { icon_id: 41000000000 } },
};

describe("normalizeGameData", () => {
  const data = normalizeGameData(raw);

  it("facility channel: blueprint facility_buff_type / RE channel; none when absent", () => {
    expect(data.recipeByItemId.get(10701000201)!.facilityChannel).toBe("cap");
    expect(data.recipeByItemId.get(60701000201)!.facilityChannel).toBe("reverse_blueprint");
    expect(data.recipeByItemId.get(27011000000)!.facilityChannel).toBeUndefined();
    expect(data.facilities).toBeUndefined();
  });

  it("maps a manufacture blueprint to a Recipe", () => {
    const r = data.recipeByItemId.get(10701000201)!;
    expect(r).toMatchObject({
      blueprintId: 60701000201,
      name: "Naglfar",
      categoryName: "Ships",
      groupName: "Dreadnoughts",
      groupId: 1000070,
      kind: "manufacture",
      outputNumber: 1,
      manufactureCost: 2500000000,
      manufactureTime: 2400000,
      passRate: 1,
      materialBase: 150,
      materialFloor: 75,
    });
    expect(r.skills).toEqual(["Dreadnought Manufacture"]); // unnamed skill id skipped
    expect(r.materials).toEqual([
      { id: 27011000000, name: "Capital Ship Maintenance Bay", type: "Components", quantity: 5 },
      { id: 99, name: "#99", type: "Components", quantity: 2 },
    ]);
  });

  it("blueprint with an unknown amend attribute has no skills and base 150", () => {
    const r = data.recipeByItemId.get(23203000000)!;
    expect(r.skills).toEqual([]);
    expect(r.materialBase).toBe(150);
    expect(r.outputNumber).toBe(10);
  });

  it("maps a reverse-engineering recipe with the relic first", () => {
    const r = data.recipeByItemId.get(60701000201)!;
    expect(r).toMatchObject({ kind: "reverse", passRate: 0.4, blueprintId: 0, name: "Naglfar Blueprint" });
    // Higher tiers are renamed after the basic one ("Advanced SoE …" → "Advanced SOE …").
    expect(r.skills).toEqual(["SOE Invention", "Advanced SOE Invention"]);
    expect(data.skillByName.get("Advanced SOE Invention")).toMatchObject({ efficiency: [], rate: [0, 0, 10, 20, 30] });
    expect(r.materials).toEqual([
      { id: 44030000011, name: "Minmatar Dreadnought Debris", type: "Relic", quantity: 64 },
      { id: 27021000016, name: "Datacore A", type: "Datacore", quantity: 100 },
      { id: 27021000010, name: "Datacore B", type: "Datacore", quantity: 100 },
    ]);
  });

  it("craftables: one per recipe, sorted by name, ids = product ids", () => {
    expect(data.craftables.map((c) => c.id)).toEqual([23203000000, 27011000000, 10701000201, 60701000201]);
  });

  it("skills: a skill shared by several attributes is defined once, by name", () => {
    expect(data.skillByName.size).toBe(3); // + two reverse skills
    expect(data.skillByName.get("Dreadnought Manufacture")!.efficiency).toEqual([4, 8, 12, 16, 20]);
    expect(data.recipeByItemId.get(27011000000)!.skills).toEqual(["Dreadnought Manufacture"]);
  });

  it("icons: items.json first, then recipe/material icon ids", () => {
    expect(data.iconByItemId.get(10701000201)).toBe(10701000411);
    expect(data.iconByItemId.get(27011000000)).toBe(27011000000);
    expect(data.iconByItemId.get(27021000010)).toBe(27000000012);
  });
});
