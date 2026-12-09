"""Run an exported dataset using a local Python interpreter."""
import argparse
from pathlib import Path
import sys

from . import VERSION
from .protocol import encode, read, write
from .runner import load_package, stop_flag, supervise


def main():
    parser=argparse.ArgumentParser(description="Goc Hoc Nho experiment engine "+VERSION)
    sub=parser.add_subparsers(dest="command",required=True)
    run=sub.add_parser("run")
    run.add_argument("package",type=Path)
    run.add_argument("--output",type=Path,required=True)
    run.add_argument("--checkpoint",type=Path)
    run.add_argument("--resume",action="store_true")
    control=sub.add_parser("control")
    control.add_argument("action",choices=["pause","cancel"])
    control.add_argument("checkpoint",type=Path)
    replay=sub.add_parser("case")
    replay.add_argument("package",type=Path)
    replay.add_argument("inputs",type=Path)
    tutor=sub.add_parser("verify-tutor",help="Check a tutor answer against its original question")
    tutor.add_argument("question",type=Path)
    tutor.add_argument("--output",type=Path,required=True)
    args=parser.parse_args()
    try:
        if args.command=="control":
            stop_flag(args.checkpoint,args.action)
            return 0
        if args.command=="verify-tutor":
            from .tutor import MAX_PACKET_BYTES, verify_isolated
            temporary=args.output.with_name(args.output.name+".tmp")
            if args.question.resolve() in {args.output.resolve(),temporary.resolve()}:
                raise ValueError("Tutor question and report must use separate files")
            result=verify_isolated(read(args.question,MAX_PACKET_BYTES))
            write(args.output,result)
            print(result["status"],args.output)
            return 0
        package, checksum=load_package(args.package)
        if args.command=="case":
            values=read(args.inputs,5000)
            if not isinstance(values,dict) or set(values)!=set(package["settings"]["variables"]):
                raise ValueError("Case must contain every declared input")
            # The same bounded process and comparison rules apply to a one-case replay.
            package["settings"]|={"testStrategies":["regression"],"regressionCases":[values],"sampleCount":1,
                                  "acceptanceCriteria":{"minEvaluated":1,"minPassRate":1}}
            from tempfile import TemporaryDirectory
            from .protocol import REPORT, unpack
            with TemporaryDirectory() as directory:
                result=unpack(supervise(package,checksum,Path(directory)/"case"),REPORT)
                print(encode({key:result[key] for key in ("outcome","counterexamples","counts")}))
                return 0
        checkpoint=args.checkpoint or args.output.with_suffix(".checkpoint.json")
        protected={args.output.resolve(),checkpoint.resolve(),args.package.resolve()}
        if len(protected)!=3:
            raise ValueError("Package, checkpoint and report must use separate files")
        result=supervise(package,checksum,checkpoint,args.resume,
                         notify=lambda count:print(f"{count['unique']} unique / {count['evaluated']} evaluated",flush=True))
        if result.get("status")=="PAUSED":
            print("PAUSED. Resume with --resume and the same checkpoint.")
            return 0
        write(args.output,result)
        print("Saved",args.output)
        return 0
    except (ValueError,KeyError,TypeError,OSError,RecursionError) as error:
        print("Error:",error,file=sys.stderr)
        return 2


if __name__=="__main__":
    raise SystemExit(main())
