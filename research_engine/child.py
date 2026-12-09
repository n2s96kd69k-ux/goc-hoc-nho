"""Controlled calculation process. Receives JSON only and writes progress messages."""
import json
import sys
import time


def main():
    request=json.load(sys.stdin)
    settings=request["settings"]
    limits=settings["resourceLimits"]
    try:
        import resource
        ram=limits["memoryMiB"]*1024*1024
        resource.setrlimit(resource.RLIMIT_AS,(ram,ram))
        resource.setrlimit(resource.RLIMIT_CPU,(limits["cpuSeconds"],limits["cpuSeconds"]+1))
    except ImportError:
        print(json.dumps({"error":"POSIX resource controls unavailable"}),flush=True)
        return
    from fractions import Fraction
    from .formula import FormulaError
    from .solvers import Unsupported
    from .cases import generate_cases
    from .experiment import Evaluation,symbolic_check
    start=time.monotonic()
    saved=request.get("checkpoint") or {}
    try:
        engine=Evaluation(settings)
    except Unsupported as error:
        print(json.dumps({"unsupported":str(error)}),flush=True)
        return
    except FormulaError as error:
        print(json.dumps({"unsupported":str(error)}),flush=True)
        return
    index=saved.get("cursor",0)
    if saved:
        out=saved["result"]
        engine.out.update(out["counts"])
        engine.coverage.update(out["coverage"])
        # Legacy checkpoints have no full breakdown, so omit it when resuming them.
        engine.analysis = out.get("analysis")
        engine.counterexamples=out["counterexamples"]
        engine.reference_errors.update(out["referenceErrors"])
        engine.seen={tuple((name,Fraction(value)) for name,value in item) for item in saved["seen"]}
        engine.candidate_ns=out["benchmark"]["candidateNs"]
        engine.reference_ns=out["benchmark"]["referenceNs"]
    elapsed=saved.get("elapsedSeconds",0)
    def progress(cursor,phase):
        checkpoint={"cursor":cursor,"phase":phase,"result":engine.report(),
                    "elapsedSeconds":elapsed+time.monotonic()-start,
                    "seen":[[(name,str(value)) for name,value in item] for item in sorted(engine.seen)]}
        print(json.dumps({"checkpoint":checkpoint}),flush=True)
    cursor=index
    for position,(strategy,case) in enumerate(generate_cases(settings),1):
        if position<=index:
            continue
        engine.accept(strategy,case)
        cursor=position
        if position % 100 == 0:
            progress(position,"numeric")
    progress(cursor,"symbolic")
    symbolic=symbolic_check(settings)
    report=engine.report()
    rss=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    report["benchmark"].update(peakMemoryKiB=int(rss/1024) if sys.platform=="darwin" else int(rss),
                               estimatedSteps=settings.get("estimatedSteps"),
                               estimatedCalculatorSteps=settings.get("estimatedCalculatorSteps"))
    print(json.dumps({"result":report,"symbolic":symbolic,
                      "elapsedSeconds":elapsed+time.monotonic()-start}),flush=True)


if __name__=="__main__":
    main()
