"""Resolve soul names and exact attributes from the running client's config tables."""
from collections import OrderedDict
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any, NotRequired, TypedDict, TypeVar

from ..icon_resources import has_icon_resource
from .memory import Objects

LABELS = {
    "attackAdditionVal": "攻击", "defenseAdditionVal": "防御", "maxHpAdditionVal": "生命",
    "speedAdditionVal": "速度", "attackAdditionRate": "攻击加成", "defenseAdditionRate": "防御加成",
    "maxHpAdditionRate": "生命加成", "critRateAdditionVal": "暴击", "critPowerAdditionVal": "暴击伤害",
    "debuffEnhance": "效果命中", "debuffResist": "效果抵抗", "speedAdditionRate": "速度加成",
}
PERCENT = {name for name in LABELS if name.endswith("Rate")} | {
    "critRateAdditionVal", "critPowerAdditionVal", "debuffEnhance", "debuffResist"}


class Attribute(TypedDict):
    name: str
    label: str
    value: float
    percent: bool
    rolls: int


class Roll(TypedDict):
    name: str
    factor: float


class Soul(TypedDict):
    id: str
    itemId: int | None
    suitId: int | None
    position: int | None
    baseAttributeIndex: int | None
    baseValue: float | None
    attributeRolls: list[Roll]
    name: NotRequired[str]
    iconKey: NotRequired[str | None]
    iconUrl: NotRequired[str | None]
    mainAttribute: NotRequired[Attribute | None]
    subAttributes: NotRequired[list[Attribute]]
    attributesComplete: NotRequired[bool]
    intrinsicAttributes: NotRequired[list[Attribute]]
    setEffects: NotRequired[list[str]]


# Enrichment updates the same record, preserving any additional caller fields.
_Soul = TypeVar("_Soul", bound=Soul)


class TableRow(TypedDict, total=False):
    equipType: int
    suit_n: str
    icon: str
    base_attr: Sequence[tuple[str, float]]
    rand_id: int
    attr_list: Sequence[tuple[str, float, int]]
    attrs: Sequence[tuple[str, float]]
    suitAttrDesc: Sequence[Sequence[str]]


def attribute(name: str, value: float, rolls: int = 1) -> Attribute:
    return {"name": name, "label": LABELS.get(name, name), "value": value,
            "percent": name in PERCENT, "rolls": rolls}


def native_cached_rows(objects: Objects, address: int) -> dict[Any, Any]:
    """Inspect already decoded bindict rows; never run client deserialization code."""
    r = objects.r
    state = r.ptr(address + 16)
    if not state:
        return objects.value(address)
    found, seen = {}, set()
    for start in (r.ptr(state + 88), r.ptr(state + 96)):
        node = start
        for _ in range(10000):
            r.check()
            if not node or node in seen:
                break
            seen.add(node)
            try:
                next_node = r.ptr(node)
            except ValueError:
                break
            try:
                obj = r.ptr(node + 24)
                if objects.type_name(obj) == "taggeddict.taggeddict":
                    row = objects.value(obj)
                    if isinstance(row.get("id"), int) and "attr_list" in row:
                        found[row["id"]] = row
            except (ValueError, UnicodeError, KeyError):
                pass
            node = next_node
    return found


def client_tables(objects: Objects, equip_module: int) -> dict[str, Any]:
    r = objects.r
    equip = r.module_dictionary(equip_module)
    result = {}
    for key, name in (("DATA_EQUIP_INIT", "init"), ("EQUIP_SUIT", "suits"),
                      ("DATA_EQUIP_ATTR", "random"), ("DATA_EQUIP_RANDOM_ATTR", "single")):
        fields = objects.fields(equip[key])
        module = r.module_dictionary(fields["_dataModule"])
        source = module["data"]
        if objects.type_name(source) == "BindictProxy":
            source = objects.fields(source)["bindict_data"]
        result[name] = native_cached_rows(objects, source) if objects.type_name(source) == "bindict.bindict" else objects.value(source)
    return result


ICON_DIRECTORY = "assets/soul-icons"


def icon_url(suit_id: int | None, icon_root: Path | None) -> str | None:
    """Renderer URL for a suit icon, or None when it was not downloaded.

    图标取自藏宝阁官方资源（``https://cbg-yys.res.netease.com/game_res/suit/<套装编号>.png``），
    发布时收纳于 ``resources/onmyoji-icons.asar``，兼容开发目录的散图和旧资源地址。
    """
    if icon_root is None or not isinstance(suit_id, int):
        return None
    relative = f"{ICON_DIRECTORY}/{suit_id}.png"
    if not has_icon_resource(icon_root, relative):
        return None
    return f"onmyoji-resource://project/{relative}"


def enrich(
    soul: _Soul,
    record: Mapping[str, object],
    tables: Mapping[str, Mapping[int | None, TableRow]],
    icon_root: Path | None = None,
) -> _Soul:
    init: TableRow = tables.get("init", {}).get(soul["itemId"], {})
    # Reward/special items such as 180001 do not encode their slot in the ten-thousands digit.
    # The client's init table explicitly records slots 1..6 as equipType 11..16.
    equip_type = init.get("equipType")
    if type(equip_type) is int and 11 <= equip_type <= 16:
        soul["position"] = equip_type - 10
    suit: TableRow = tables.get("suits", {}).get(soul["suitId"], {})
    soul["name"] = suit.get("suit_n") or f"套装 {soul['suitId']}"
    soul["iconKey"] = suit.get("icon")
    soul["iconUrl"] = icon_url(soul["suitId"], icon_root)
    soul["mainAttribute"] = None
    base = init.get("base_attr", [])
    index = soul["baseAttributeIndex"]
    if isinstance(index, int) and 0 <= index < len(base) and soul["baseValue"] is not None:
        soul["mainAttribute"] = attribute(base[index][0], soul["baseValue"])
    config: TableRow = tables.get("random", {}).get(init.get("rand_id"), {})
    coefficients = {row[0]: row[1] for row in config.get("attr_list", [])}
    accumulated: OrderedDict[str, tuple[float, int]] = OrderedDict()
    for roll in soul["attributeRolls"]:
        name = roll["name"]
        factor, count = accumulated.get(name, (0., 0))
        accumulated[name] = (factor + roll["factor"], count + 1)
    cached = record.get("randomAttrDict")
    soul["subAttributes"] = []
    for name, (factor, count) in accumulated.items():
        value = cached.get(name) if isinstance(cached, dict) else None
        if value is None and name in coefficients:
            value = factor * coefficients[name]
        if value is not None:
            soul["subAttributes"].append(attribute(name, value, count))
    soul["attributesComplete"] = len(soul["subAttributes"]) == len(accumulated) and soul["mainAttribute"] is not None
    soul["intrinsicAttributes"] = []
    single = record.get("single_attr")
    if isinstance(single, int):
        soul["intrinsicAttributes"] = [attribute(row[0], row[1]) for row in tables.get("single", {}).get(single, {}).get("attrs", [])]
    soul["setEffects"] = [text for group in suit.get("suitAttrDesc", []) for text in group if isinstance(text, str)]
    return soul
