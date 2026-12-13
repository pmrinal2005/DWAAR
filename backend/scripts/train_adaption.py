"""Opt-in Adaption AutoScientist SFT. Never upload eval, production or user data."""

import argparse
import hashlib

from scripts.prepare_datasets import ROOT, prepare


def start():
    from adaption import Adaption

    prepare()
    path = ROOT / "train_sft.jsonl"
    client = Adaption()
    dataset = client.datasets.upload_file(
        str(path), processing_mode="raw", column_mapping={"prompt": "prompt", "completion": "completion"}
    )
    client.datasets.wait_for_completion(dataset.dataset_id)
    run = client.autoscientist.create(
        dataset_id=dataset.dataset_id,
        training_method="instruction",
        max_iterations=1,
        idempotency_key="pm3-" + hashlib.sha256(path.read_bytes()).hexdigest()[:32],
    )
    print("Adaption SFT run:", run.id)
    result = client.autoscientist.wait_for_completion(run.id)
    if result.status != "succeeded":
        raise RuntimeError("Training did not succeed; inspect the run in Adaption")
    output = ROOT.parent / "private"
    output.mkdir(exist_ok=True)
    path = output / "checkpoint.tgz"
    if not result.download_available:
        raise RuntimeError("Checkpoint is not yet downloadable")
    with client.autoscientist.with_streaming_response.download(run.id) as response:
        response.stream_to_file(str(path))
    with path.open("rb") as f:
        print("Checkpoint SHA256:", hashlib.file_digest(f, "sha256").hexdigest())


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--start-paid-run", action="store_true", required=True)
    cli.parse_args()
    start()
