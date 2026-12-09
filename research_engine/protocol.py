"""Versioned JSON envelopes shared with the web experiment registry."""
import hashlib
import json
import math
from pathlib import Path
import re
from .formula import NAME, rational
from .cases import domains

PACKAGE = "ghn-experiment-package/1"
REPORT = "ghn-experiment-report/1"
MAX_BYTES = 500_000
STRATEGIES = {"random","boundary","special","exhaustive","property","adversarial","regression","holdout"}
KEY = re.compile(r"[A-Za-z0-9_-]{1,100}\Z")
HASH = re.compile(r"[a-f0-9]{64}\Z")


def encode(value):
    return json.dumps(value,ensure_ascii=False,separators=(",",":"),allow_nan=False)


def sha(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def pack(schema, value):
    payload=encode(value)
    return {"schema":schema,"payload":payload,"sha256":sha(payload)}


def unique_keys(pairs):
    value=dict(pairs)
    if len(value)!=len(pairs):
        raise ValueError("Duplicate JSON keys")
    return value


def parse(text):
    def invalid(value):
        raise ValueError("Non-finite JSON value: "+value)
    return json.loads(text,object_pairs_hook=unique_keys,parse_constant=invalid)


def unpack(envelope, expected):
    if not isinstance(envelope,dict) or set(envelope)!={"schema","payload","sha256"} or envelope["schema"]!=expected:
        raise ValueError("Unexpected JSON envelope")
    payload=envelope["payload"]
    if not isinstance(payload,str) or len(payload.encode("utf-8"))>MAX_BYTES or sha(payload)!=envelope["sha256"]:
        raise ValueError("Invalid payload checksum or size")
    return parse(payload)


def read(path, max_size=MAX_BYTES*2):
    with Path(path).open("rb") as file:
        data=file.read(max_size+1)
    if len(data)>max_size:
        raise ValueError("JSON file is too large")
    return parse(data.decode("utf-8"))


def write(path,value):
    path=Path(path)
    temp=path.with_name(path.name+".tmp")
    temp.write_text(encode(value),encoding="utf-8")
    temp.replace(path)


def integer(value,low,high):
    if type(value) is not int or not low<=value<=high:
        raise ValueError("Invalid integer limit")


def number(value,low,high):
    if type(value) not in (int,float) or not math.isfinite(value) or not low<=value<=high:
        raise ValueError("Invalid numeric limit")


def validate_settings(settings):
    if not isinstance(settings,dict):
        raise ValueError("Invalid settings")
    variables=settings["variables"]
    if not isinstance(variables,list) or not 1<=len(variables)<=5 or len(set(variables))!=len(variables) or any(
         not isinstance(v,str) or not NAME.fullmatch(v) or v in {"sqrt","abs","result","True","False","and","or","not"} for v in variables):
        raise ValueError("Declare one to five distinct variable names")
    if set(settings["variableDomains"])!=set(variables):
        raise ValueError("Domain variables do not match")
    domains(settings)
    for key in ("candidateExpression","referenceExpression","applicabilityConditions"):
        if not isinstance(settings[key],str) or len(settings[key])>1200:
            raise ValueError("Invalid expression size")
    if not isinstance(settings["referenceSolverId"],str) or not KEY.fullmatch(settings["referenceSolverId"]):
        raise ValueError("Invalid solver identifier")
    strategy=settings["testStrategies"]
    if not isinstance(strategy,list) or not strategy or len(strategy)>8 or set(strategy)-STRATEGIES or len(set(strategy))!=len(strategy):
        raise ValueError("Invalid test strategies")
    integer(settings["sampleCount"],1,20000)
    integer(settings["randomSeed"],0,4294967295)
    number(settings["absoluteTolerance"],0,0.01)
    number(settings["relativeTolerance"],0,0.01)
    criteria=settings["acceptanceCriteria"]
    integer(criteria["minEvaluated"],1,settings["sampleCount"])
    number(criteria["minPassRate"],0,1)
    limits=settings["resourceLimits"]
    integer(limits["wallSeconds"],1,600)
    integer(limits["cpuSeconds"],1,600)
    integer(limits["memoryMiB"],128,1024)
    for key in ("regressionCases","holdoutCases"):
        cases=settings.get(key,[])
        if not isinstance(cases,list) or len(cases)>100:
            raise ValueError("Invalid supplied cases")
        for case in cases:
            if not isinstance(case,dict) or set(case)!=set(variables):
                raise ValueError("Invalid supplied row")
            for value in case.values():
                rational(value)
    props=settings.get("properties",[])
    if not isinstance(props,list) or len(props)>5 or any(not isinstance(s,str) or not s or len(s)>1200 for s in props):
        raise ValueError("Invalid properties")
    for key in ("estimatedSteps","estimatedCalculatorSteps"):
        if settings.get(key) is not None:
            integer(settings[key],0,100000)
    if "property" in strategy and not props:
        raise ValueError("Property strategy requires at least one property")
    return settings


def validate_package(payload):
    if not isinstance(payload,dict) or any(not isinstance(payload.get(key),str) or not pattern.fullmatch(payload[key])
        for key,pattern in [("experimentId",KEY),("methodId",KEY),("methodContentHash",HASH)]):
        raise ValueError("Invalid identifiers")
    integer(payload["methodVersion"],1,10**7)
    if not isinstance(payload["snapshot"],str) or sha(payload["snapshot"])!=payload["methodContentHash"]:
        raise ValueError("Method snapshot checksum mismatch")
    method=parse(payload["snapshot"])
    if method.get("id")!=payload["methodId"] or method.get("version")!=payload["methodVersion"]:
        raise ValueError("Method snapshot identity mismatch")
    if payload.get("referenceSolverVersion")!="1":
        raise ValueError("Unsupported reference solver version")
    validate_settings(payload["settings"])
    return payload
