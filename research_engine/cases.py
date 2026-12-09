"""Reproducible streams of test cases and exact rational input grids."""
from itertools import product
import math
import random
from fractions import Fraction
from .formula import rational


def domains(settings):
    grids = {}
    for key in settings["variables"]:
        item = settings["variableDomains"][key]
        low, high, step = [rational(item[field]) for field in ("min", "max", "step")]
        if step <= 0 or high < low or (high-low) / step > 10**9:
            raise ValueError("Invalid or oversized domain grid")
        grids[key] = (low, high, step, int((high-low)//step) + 1)
    return grids


def valid_case(case, grids):
    return set(case) == set(grids) and all(low <= case[key] <= high and (case[key]-low) % step == 0
        for key, (low, high, step, _) in grids.items())


def generate_cases(settings):
    grids = domains(settings)
    keys = list(grids)
    rng = random.Random(settings["randomSeed"])
    base = {key: low + step*(size//2) for key, (low, _, step, size) in grids.items()}
    selected = set(settings["testStrategies"])
    maximum = settings["sampleCount"]
    count = 0
    def supplied(kind, attribute):
        if kind in selected:
            for case in settings.get(attribute, []):
                yield kind, {name: rational(value) for name, value in case.items()}
    def strategies():
        yield from supplied("holdout", "holdoutCases")
        yield from supplied("regression", "regressionCases")
        if "boundary" in selected:
            for key, (low, _, step, size) in grids.items():
                for index in sorted({0, min(1,size-1), max(size-2,0), size-1}):
                    yield "boundary", base | {key: low+index*step}
        if "special" in selected or "adversarial" in selected:
            label = "special" if "special" in selected else "adversarial"
            for key in keys:
                for value in map(Fraction, ["0", "1", "-1", "1/2", "-1/2", "1/1000", "-1/1000", "1000", "-1000"]):
                    case = base | {key:value}
                    if valid_case(case, grids):
                        yield label, case
        if "adversarial" in selected:
            for key, (_, _, step, _) in grids.items():
                for value in [step, -step, 2*step, -2*step]:
                    case = base | {key:value}
                    if valid_case(case, grids):
                        yield "adversarial", case
            for key in keys[1:]:
                for value in [base[keys[0]], -base[keys[0]]]:
                    case = base | {key:value}
                    if valid_case(case, grids):
                        yield "adversarial", case
        space = math.prod(value[3] for value in grids.values())
        if "exhaustive" in selected and space <= maximum:
            for indices in product(*(range(value[3]) for value in grids.values())):
                yield "exhaustive", {key: grids[key][0] + grids[key][2]*index for key,index in zip(keys,indices)}
        if "random" in selected or "property" in selected:
            for _ in range(maximum*4):
                case = {key: low + step*rng.randrange(size) for key,(low,_,step,size) in grids.items()}
                yield "property" if "property" in selected and ("random" not in selected or _%2==0) else "random", case
    seen = set()
    for strategy, case in strategies():
        fingerprint = tuple(sorted(case.items()))
        if fingerprint not in seen:
            if len(seen) >= maximum:
                break
            seen.add(fingerprint)
        yield strategy, case
        count += 1
        if count >= maximum*5:
            break
