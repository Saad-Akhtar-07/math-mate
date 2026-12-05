"""Student-safe projections of curated question documents."""

import copy
from ..core.config import ai_enabled, storage_configured
from ..tutoring.part_context import ai_markable_response, primary_outcome_codes


def leaf_parts(part, parent_prompts=None, parent_labels=None):
    prompts = [*(parent_prompts or []), *(part.get("prompt") or [])]
    labels = [*(parent_labels or []), *([part["label"]] if part.get("label") else [])]
    if part.get("parts"):
        return [leaf for child in part["parts"] for leaf in leaf_parts(child, prompts, labels)]
    clean = {key: value for key, value in part.items() if key != "mark_scheme"}
    clean.update({
        "label": "".join(labels) or "Answer",
        "prompt": prompts,
        "subtopicCode": (part.get("bank_alignment") or {}).get("subtopic_code") or (part.get("classification") or {}).get("subtopic_code"),
        "aiMarkable": ai_markable_response((part.get("response") or {}).get("type") or "working"),
        "visualResponse": ((part.get("response") or {}).get("type") or "working") in {
            'graph_plot', 'graph_sketch', 'graph_annotation', 'graph_annotation_and_short_answer',
            'graph_annotation_and_multiple_short_answers', 'graph_drawing', 'diagram_drawing',
            'graphical_solution', 'graph_sketch_with_annotations',
        },
    })
    return [clean]


def public_question(row):
    source = row["collection_data"]["source"]
    original = row["question_data"]
    question = {key: copy.deepcopy(value) for key, value in original.items() if key != "mark_scheme"}
    raw_parts = original.get("parts") or [{
        **original,
        "id": f"{original['id']}-main",
        "label": "Answer",
        "marks": original.get("marks", original.get("total_marks")),
        "prompt": [],
    }]
    parts = [leaf for part in raw_parts for leaf in leaf_parts(part)]
    for part in parts:
        # The same outcomes the Marker records evidence against, so the browser can
        # match a part to the student's skill estimates.
        part["outcomeCodes"] = primary_outcome_codes(part, original)
    question.update({
        "parts": parts,
        "topicCode": row["topic_code"],
        "subtopicCodes": row["subtopic_codes"],
        "paper": {
            "year": source["year"],
            "session": source["session"],
            "component": source["component"],
            "calculatorAllowed": source["calculator_allowed"],
            "file": row["source_file"],
        },
        "localDraftOnly": False,
        "capabilities": {"saveResponses": True, "submitResponses": True, "uploads": storage_configured(), "aiTutor": ai_enabled()},
        "uploadLimits": {"maxPages": 4, "maxFileBytes": 10485760, "acceptedTypes": ["image/jpeg", "image/png", "image/webp"]},
    })
    return question


def find_part(question, part_id):
    for part in question.get("parts") or []:
        if part.get("parts"):
            found = find_part(part, part_id)
            if found:
                return found
        elif part.get("id") == part_id:
            return part
    if not question.get("parts") and part_id == f"{question['id']}-main":
        return question
    return None
