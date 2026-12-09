"""Supervise a local isolated compute process and manage resumable checkpoints."""
from datetime import datetime, timezone
import os
from pathlib import Path
import queue
import signal
import subprocess
import sys
import threading
import tempfile
import stat
import time
from contextlib import contextmanager

from . import VERSION
from .experiment import COUNT_KEYS
from .protocol import PACKAGE, REPORT, encode, parse, pack, read, unpack, validate_package, write

CONTROL = {"pause","cancel"}
MAX_RESTARTS = 3


@contextmanager
def run_lock(path):
    if os.name!="posix":
        raise ValueError("Use Linux, macOS, or WSL for enforceable process resource limits")
    import fcntl
    with open(str(path)+".lock","a",encoding="utf-8") as file:
        try:
            fcntl.flock(file,fcntl.LOCK_EX|fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise ValueError("This checkpoint is already in use") from error
        yield


def session_lock():
    if os.name!="posix":
        raise ValueError("Use Linux, macOS, or WSL")
    path=Path(tempfile.gettempdir())/("ghn-experiment-"+str(os.getuid()))
    path.mkdir(mode=0o700,exist_ok=True)
    metadata=path.lstat()
    if not stat.S_ISDIR(metadata.st_mode) or metadata.st_uid!=os.getuid() or metadata.st_mode&0o077:
        raise ValueError("Unsafe temporary lock directory")
    return run_lock(path/"engine")


def now():
    return datetime.now(timezone.utc).isoformat()


def stop_flag(path, action):
    if action not in CONTROL:
        raise ValueError("Invalid control action")
    write(str(path)+".control",{"action":action})


def supervise(payload, checksum, checkpoint_path, resume=False, notify=lambda _:None):
    checkpoint_path=Path(checkpoint_path)
    signal_path=Path(str(checkpoint_path)+".control")
    with session_lock(), run_lock(checkpoint_path):
        previous=read(checkpoint_path,8_000_000) if checkpoint_path.exists() else None
        if previous and not resume:
            raise ValueError("Checkpoint exists. Use --resume or another checkpoint path")
        if resume and (not previous or previous["checksum"]!=checksum or previous["engineVersion"]!=VERSION):
            raise ValueError("Checkpoint does not belong to this package and engine")
        retries=(previous["retries"]+1) if previous else 0
        if retries>MAX_RESTARTS:
            raise ValueError("Restart limit reached")
        signal_path.unlink(missing_ok=True)
        checkpoint=previous.get("data") if previous else None
        latest=checkpoint
        report=None
        error=""
        outcome=None
        symbolic={"status":"UNKNOWN","method":"Not completed","assumptions":{}}
        # A minimal environment avoids passing API keys or service credentials to the child.
        env={key:os.environ[key] for key in ("PATH","SYSTEMROOT","LANG","LC_ALL") if key in os.environ}
        env["PYTHONUNBUFFERED"]="1"
        process=subprocess.Popen([sys.executable,"-m","research_engine.child"],stdin=subprocess.PIPE,stdout=subprocess.PIPE,
                                 stderr=subprocess.DEVNULL,text=True,encoding="utf-8",env=env)
        messages=queue.Queue()
        def pump():
            for line in process.stdout:
                messages.put(line)
            messages.put(None)
        threading.Thread(target=pump,daemon=True).start()
        started=time.monotonic()
        spent=previous.get("spentSeconds",0) if previous else 0
        def persist():
            write(checkpoint_path,{"checksum":checksum,"engineVersion":VERSION,"retries":retries,"data":latest,
                                   "spentSeconds":spent+time.monotonic()-started,"heartbeat":now()})
        try:
            process.stdin.write(encode({"settings":payload["settings"],"checkpoint":checkpoint}))
            process.stdin.close()
            persist()
            remaining=payload["settings"]["resourceLimits"]["wallSeconds"]-spent
            while True:
                if signal_path.exists():
                    action=read(signal_path)["action"]
                    if action in CONTROL:
                        outcome={"pause":"PAUSED","cancel":"CANCELLED"}[action]
                        break
                if time.monotonic()-started>remaining:
                    outcome="INCONCLUSIVE"
                    error="wall-time-limit"
                    if latest and latest["phase"]=="symbolic":
                        symbolic["status"]="TIMEOUT"
                    break
                try:
                    line=messages.get(timeout=0.15)
                except queue.Empty:
                    continue
                if line is None:
                    outcome="INCONCLUSIVE" if process.wait()==-getattr(signal,"SIGXCPU",24) else "ERROR"
                    error="resource-limit-or-worker-interrupted"
                    break
                message=parse(line)
                if "checkpoint" in message:
                    latest=message["checkpoint"]
                    persist()
                    notify(latest["result"]["counts"])
                elif "result" in message:
                    report=message["result"]
                    symbolic=message["symbolic"]
                    outcome=report["outcome"]
                    break
                else:
                    outcome="UNSUPPORTED" if "unsupported" in message else "ERROR"
                    error=message.get("unsupported",message.get("error","worker-error"))
                    break
        except KeyboardInterrupt:
            outcome="PAUSED"
        finally:
            if process.poll() is None:
                process.kill()
            process.wait()
            process.stdout.close()
            persist()
        if outcome=="PAUSED":
            return {"status":"PAUSED","checkpoint":str(checkpoint_path)}
        if not report:
            report=latest["result"] if latest else {
                "counts":dict.fromkeys(COUNT_KEYS,0),"coverage":{},"counterexamples":[],"referenceErrors":{},
                "passRate":None,"benchmark":{},
            }
        if error=="wall-time-limit":
            report["counts"]["timeouts"]+=1
        for item in report["counterexamples"]:
            item["methodVersion"]=payload["methodVersion"]
            item["detectedAt"]=now()
        return pack(REPORT,{
            **report,"outcome":outcome,"status":"CANCELLED" if outcome=="CANCELLED" else "COMPLETED",
            "schemaVersion":1,"experimentId":payload["experimentId"],"methodId":payload["methodId"],
            "methodVersion":payload["methodVersion"],"methodContentHash":payload["methodContentHash"],
            "packageChecksum":checksum,"randomSeed":payload["settings"]["randomSeed"],"referenceSolverVersion":payload["referenceSolverVersion"],
            "engineVersion":VERSION,"symbolic":symbolic,"elapsedSeconds":spent+time.monotonic()-started,
            "limitations":["Finite testing is not proof","Hardware timing is not learner solving time",error],
            "source":"LOCAL","assurance":"UNVERIFIED","createdAt":now(),
        })


def load_package(path):
    envelope=read(path)
    return validate_package(unpack(envelope,PACKAGE)),envelope["sha256"]
