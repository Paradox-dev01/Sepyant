"""QLoRA fine-tuning pipeline for Sepyant-Qwen2.5-7B-SQA (fits Google Colab T4 15GB VRAM)."""

import os
from pathlib import Path
from typing import Any


def build_qlora_config(
    base_model: str = "Qwen/Qwen2.5-7B-Instruct",
    output_dir: str = "models/sepyant-sqa-lora",
    epochs: int = 3,
    learning_rate: float = 2e-4,
    lora_r: int = 16,
    lora_alpha: int = 32,
    max_seq_length: int = 2048,
) -> dict[str, Any]:
    return {
        "base_model": base_model,
        "output_dir": output_dir,
        "epochs": epochs,
        "learning_rate": learning_rate,
        "lora_r": lora_r,
        "lora_alpha": lora_alpha,
        "lora_dropout": 0.05,
        "target_modules": ["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"],
        "max_seq_length": max_seq_length,
        "per_device_train_batch_size": 1,
        "gradient_accumulation_steps": 8,
        "optim": "paged_adamw_8bit",
        "fp16": True,
        "bf16": False,
    }


def train_qlora(
    train_jsonl: str,
    val_jsonl: str | None = None,
    *,
    base_model: str | None = None,
    output_dir: str | None = None,
    epochs: int = 3,
    learning_rate: float = 2e-4,
    max_steps: int = -1,
) -> dict[str, Any]:
    import torch

    if not torch.cuda.is_available():
        raise RuntimeError(
            "QLoRA training requires a CUDA GPU (e.g., Google Colab T4 GPU: Runtime > Change runtime type > T4 GPU)."
        )

    from datasets import load_dataset
    from peft import LoraConfig, prepare_model_for_kbit_training
    from transformers import AutoModelForCausalLM, AutoTokenizer, BitsAndBytesConfig
    from trl import SFTConfig, SFTTrainer

    cfg = build_qlora_config(
        base_model=base_model or os.getenv("LOCAL_HF_MODEL", "Qwen/Qwen2.5-7B-Instruct"),
        output_dir=output_dir or os.getenv("SEPYANT_LORA_PATH", "models/sepyant-sqa-lora"),
        epochs=epochs,
        learning_rate=learning_rate,
    )
    Path(cfg["output_dir"]).mkdir(parents=True, exist_ok=True)

    bnb_config = BitsAndBytesConfig(
        load_in_4bit=True,
        bnb_4bit_quant_type="nf4",
        bnb_4bit_compute_dtype=torch.float16,  # T4 does not support native bf16
        bnb_4bit_use_double_quant=True,
    )

    tokenizer = AutoTokenizer.from_pretrained(cfg["base_model"])
    if tokenizer.pad_token is None:
        tokenizer.pad_token = tokenizer.eos_token
    tokenizer.padding_side = "right"

    model = AutoModelForCausalLM.from_pretrained(
        cfg["base_model"],
        quantization_config=bnb_config,
        device_map="auto",
    )
    model.config.use_cache = False
    model = prepare_model_for_kbit_training(model)

    lora_config = LoraConfig(
        r=cfg["lora_r"],
        lora_alpha=cfg["lora_alpha"],
        lora_dropout=cfg["lora_dropout"],
        bias="none",
        task_type="CAUSAL_LM",
        target_modules=cfg["target_modules"],
    )

    data_files: dict[str, str] = {"train": train_jsonl}
    if val_jsonl and Path(val_jsonl).exists():
        data_files["validation"] = val_jsonl
    ds = load_dataset("json", data_files=data_files)

    def _format_chat(example: dict[str, Any]) -> dict[str, str]:
        return {"text": tokenizer.apply_chat_template(example["messages"], tokenize=False)}

    ds = ds.map(_format_chat)

    sft_kwargs: dict[str, Any] = {
        "output_dir": cfg["output_dir"],
        "num_train_epochs": cfg["epochs"],
        "max_steps": max_steps,
        "per_device_train_batch_size": cfg["per_device_train_batch_size"],
        "gradient_accumulation_steps": cfg["gradient_accumulation_steps"],
        "learning_rate": cfg["learning_rate"],
        "lr_scheduler_type": "cosine",
        "warmup_ratio": 0.05,
        "logging_steps": 5,
        "save_strategy": "epoch",
        "eval_strategy": "epoch" if "validation" in ds else "no",
        "optim": cfg["optim"],
        "fp16": True,
        "bf16": False,
        "gradient_checkpointing": True,
        "report_to": "none",
        "dataset_text_field": "text",
        "max_length": cfg["max_seq_length"],
    }

    # Handle trl API differences cleanly (max_length vs max_seq_length across trl versions)
    try:
        training_args = SFTConfig(**sft_kwargs)
    except TypeError:
        sft_kwargs.pop("max_length", None)
        sft_kwargs["max_seq_length"] = cfg["max_seq_length"]
        try:
            training_args = SFTConfig(**sft_kwargs)
        except TypeError:
            sft_kwargs.pop("dataset_text_field", None)
            sft_kwargs.pop("max_seq_length", None)
            training_args = SFTConfig(**sft_kwargs)

    trainer_kwargs: dict[str, Any] = {
        "model": model,
        "args": training_args,
        "train_dataset": ds["train"],
        "eval_dataset": ds.get("validation"),
        "peft_config": lora_config,
    }
    try:
        trainer = SFTTrainer(processing_class=tokenizer, **trainer_kwargs)
    except TypeError:
        trainer = SFTTrainer(tokenizer=tokenizer, **trainer_kwargs)

    train_out = trainer.train()
    trainer.model.save_pretrained(cfg["output_dir"])
    tokenizer.save_pretrained(cfg["output_dir"])

    return {
        "status": "trained",
        "output_dir": cfg["output_dir"],
        "train_loss": float(getattr(train_out, "training_loss", 0.0)),
        "global_step": int(getattr(train_out, "global_step", 0)),
    }
