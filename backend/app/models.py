"""
Pydantic models for the curation-validation checklist, mirroring
curation-validation_<UUID>.md table-for-table, so a validation run on this
app maps 1:1 onto the existing manual form and nothing in the sign-off
gets lost in translation.
"""
from __future__ import annotations
from typing import Optional, Literal
from pydantic import BaseModel, Field

CheckAnswer = Literal["YES", "NO", "NA", "PENDING"]


class CheckItem(BaseModel):
    label: str
    answer: CheckAnswer = "PENDING"
    comment: str = ""
    # filled in automatically by a mechanical check; None if this item has
    # no automated check and is left to the secondary curator's judgement
    auto_result: Optional[CheckAnswer] = None
    auto_note: Optional[str] = None
    description: str = ""          # what the form asks for this item (from the curation validation form)


class DatasetInfo(BaseModel):
    """Table 1."""
    primary_curator_name: str = ""
    dataset_title: str = ""
    gitlab_issue_url: str = ""
    dataset_version_uuid: str = ""
    # filled from the KG when the run starts
    dataset_uuid: str = ""
    version_identifier: str = ""


class SecondaryCuratorInfo(BaseModel):
    """Table 2."""
    secondary_curator_name: str = ""
    validation_date: str = ""


class DataDescriptorChecks(BaseModel):
    """Table 3 — kept fully manual: text-matching/content-quality
    judgement calls are out of scope for automation in v1."""
    items: list[CheckItem] = Field(default_factory=list)


class StructureChecks(BaseModel):
    """Table 4."""
    items: list[CheckItem] = Field(default_factory=list)


class KGEMetadataChecks(BaseModel):
    """Table 5 — dataset/version, subject(group)(state),
    tissue sample (collection)(state), and project fields."""
    dataset_and_version: list[CheckItem] = Field(default_factory=list)
    subjects: list[CheckItem] = Field(default_factory=list)
    tissue_samples: list[CheckItem] = Field(default_factory=list)
    project: list[CheckItem] = Field(default_factory=list)


class FileRepositoryChecks(BaseModel):
    """Table 6."""
    items: list[CheckItem] = Field(default_factory=list)


class ValidationRun(BaseModel):
    id: Optional[str] = None
    created_at: Optional[str] = None
    created_by: Optional[str] = None
    status: Literal["draft", "submitted"] = "draft"

    dataset_info: DatasetInfo = DatasetInfo()
    secondary_curator_info: SecondaryCuratorInfo = SecondaryCuratorInfo()
    data_descriptor_checks: DataDescriptorChecks = DataDescriptorChecks()
    structure_checks: StructureChecks = StructureChecks()
    kge_metadata_checks: KGEMetadataChecks = KGEMetadataChecks()
    file_repository_checks: FileRepositoryChecks = FileRepositoryChecks()

    # raw KG pull, kept alongside the run so the exported document can
    # quote exact field values and so a re-opened draft doesn't need to
    # re-fetch the KG to show what it last saw
    kg_snapshot: Optional[dict] = None

    # what was fetched besides the KG, and what was made of it (see routes/validation.py)
    sources: dict = Field(default_factory=dict)        # per source: {"ok": bool, "error": str|None, "fetched_at": iso, ...}
    descriptor: Optional[dict] = None                  # {"name", "text"} of the data descriptor from the Collab drive
    draft: Optional[dict] = None                       # the metadata draft of the Collab drive (wizard form data)
    bucket: Optional[dict] = None                      # {"bucket", "summary", "error"} names-only listing
    comparison: Optional[dict] = None                  # draft against the KG, bucket identifiers against the KG
    llm_review: Optional[dict] = None                  # suggestions of the language model


# (label, what the form asks). The labels are what the automatic checks in checks.py are keyed by.
# Source: curation-validation_<UUID>.docx, Tables 3-6, in the order of the form.
DEFAULT_TABLE3_ITEMS = [
    ("Data Descriptor present and uploaded", "The data descriptor (.docx) is in the designated Collab folder. At the validation stage it is only there; the PDF in the bucket is added afterwards."),
    ("All mandatory fields are filled in", "All mandatory fields of the data descriptor are filled in. (If the Data Descriptor is a SciData publication, only check that it is correctly linked to the dataset and disregard Table 6.)"),
    ("Data Descriptor is proofread (no flaws or typos)", "The DD is proofread: no apparent flaws or typos in the DD."),
    ("Data Descriptor matches the dataset content", "Extra check of this tool: the descriptor agrees with the metadata in the KG and with the files in the bucket."),
    ("Data Descriptor free of placeholder/template text", "Extra check of this tool: no template or placeholder text is left in the descriptor."),
]

DEFAULT_TABLE4_ITEMS = [
    ("Consistency across similar datasets", "Consistency across similar datasets shared via the KG? I.e. across datasets shared by the same group/custodian."),
    ("File storage", "The designated folder in the internal Collab contains (at least): the curation request form (pdf), the metadata forms (json + excel if the wizard is used) and the DD in docx."),
]

DEFAULT_TABLE5_DS_DSV_ITEMS = [
    ("Dataset", "The dataset version is attached to the relevant dataset."),
    ("Full name", "DS(V) full name, at DS or DSV: the title is clear, error-free, and matches the title in the DD."),
    ("Description", "At DS or DSV: the description is clear and error-free. It matches the DD abstract (a match is not needed if a separate description is submitted)."),
    ("Custodian", "At DS or DSV: the correct name, email and affiliation is added as listed in the metadata submitted and the DD."),
    ("Authors", "At DS or DSV: the authors/contributors are listed as in the metadata submitted and the DD, including their correct order (important if authors differ between versions)."),
    ("Version identifier", "Version ID is added. First versions received \"v1\" or the ID stated by the data provider. Later versions received the ID stated by the data provider."),
    ("Version innovation", "Version-specific information is added to the dataset version."),
    ("File repository", "The dataset version has a file repository attached. The URL points to the correct repository."),
    ("DOI", "The DOI to the original/external dataset is functional. Only applicable for a previously published dataset with a DOI."),
    ("How to cite", "Check that the citation information is displayed. For datasets with externally issued DOIs."),
    ("Accessibility", "The relevant accessibility as listed in the metadata is added."),
    ("Licence", "The correct licence as listed in the metadata is added."),
    ("Full documentation", "The correct Data Descriptor is added (as file or URL) and available."),
    ("Ethics assessment", "The appropriate ethics assessment is selected based on the ethics evaluation (check GitLab)."),
    ("Related publication", "DOI of the related publication as stated in the submitted metadata is correctly filled in."),
    ("Data type", "At least one data type has been indicated and it is representative for the dataset."),
    ("Experimental approach", "The dataset version has the relevant experimental approaches attached."),
    ("Technique", "Relevant and fitting techniques are attached to the dataset version. The main techniques described in the DD are included."),
    ("Behavioral protocol", "The relevant behavioral protocols have been set up in the right format (incl. citation in the name)."),
    ("Preparation design", "A preparation value (e.g. in vivo) is added and it is representative for the dataset."),
    ("Study target", "A study target is added. If a brain region is added as a study target: the species and age category correspond with the atlas region and the correct version (PE/PEV) is used."),
    ("Keywords", "The dataset version has appropriate keywords attached and they do not overlap (exactly or as synonym) with other metadata attached to the DSV."),
]

# For all subject information, first and foremost check that the info in the DD is correct (it will be published).
DEFAULT_TABLE5_SUBJECT_ITEMS = [
    ("Subject(group)s exist", "The dataset may or may not have specimen. If Subject(group)s exist/do not exist, is this correct? (If no, disregard the remaining questions.)"),
    ("Internal identifier", "The subject (group) has an internal identifier that is a unique part of the file name or the file path for the specific subject(group)."),
    ("Age", "The subject (group) state has the correct age (e.g. 10 months) added based on the submitted metadata and the DD."),
    ("Age category", "The correct age category (e.g. Adult) is added based on the age (for rodents, see the GP doc)."),
    ("Sex", "The sex is correct according to the submitted metadata and the DD."),
    ("Strain", "The strain/species is correct according to the submitted metadata and the DD, and the highest level of detail is achieved."),
    ("Attribute", "Attribute (SubjectState): an appropriate attribute is added."),
    ("DD check for Subject(group)s", "The Subject(group)s in the metadata match the specimen in the DD (number, strain/species, IDs, etc)."),
    ("Repository check for Subject(group)s", "The Subject(group)s in the metadata are consistent with the uploaded data files."),
]

DEFAULT_TABLE5_TISSUE_ITEMS = [
    ("TS(C)s exist", "The dataset may or may not have tissue samples. If TS(C)s exist/do not exist, is this correct? (If no, disregard the remaining questions.)"),
    ("Internal identifier", "The sample has an internal identifier that is a unique part of the file name or the file path for the specific subject(group)."),
    ("Type", "Type is correctly filled in."),
    ("Strain", "The strain/species is correct according to the submitted metadata and the DD, and the highest level of detail is achieved."),
    ("Sex", "The sex is correct according to the submitted metadata and the DD."),
    ("Origin", "Origin is correctly filled in."),
    ("Anatomical location", "The relevant and correct anatomical regions of the sample are added. The choice of anatomical location (TSC) vs. brain region in study target (DSV) makes sense (they can be the same but do not have to be)."),
    ("Descended from", "The tissue sample is linked to the appropriate specimen."),
    ("DD check for TS(C)", "The TS(C) in the metadata match the specimen in the DD (number, strain/species, IDs, etc)."),
    ("Repository check for TS(C)", "The TS(C) in the metadata are consistent with the uploaded data files."),
]

# Project, then the additional DSV fields of the form ("check if filled in")
DEFAULT_TABLE5_PROJECT_ITEMS = [
    ("Project exists", "The dataset may or may not be included in a project. If a project exists/does not exist, is this correct? (If no, disregard the remaining project questions.)"),
    ("Datasets linked", "The project includes at least 2 datasets (required)."),
    ("Dataset/DSVs linked", "The correct dataset/DSV(s) is linked (if several versions, ensure only the correct ones are linked / link the dataset only if all can be linked)."),
    ("Project full name", "The title is clear, error-free and consistent."),
    ("Project description", "The summary is clear and error-free (typos)."),
    ("Input data", "For derived data: the input data reflects the raw data of the dataset."),
    ("Other contribution", "Additional (check if filled in)."),
    ("Is new version of", "Additional (check if filled in)."),
    ("Is alternative version of", "Additional (check if filled in)."),
    ("Homepage", "Additional (check if filled in)."),
    ("Support channel", "Additional (check if filled in)."),
    ("Release date", "Additional (check if filled in)."),
    ("Funding", "Additional (check if filled in)."),
]

DEFAULT_TABLE6_ITEMS = [
    ("Naming convention followed", "The name of the repository (CSCS container or data proxy bucket) follows our naming convention."),
    ("Organization consistent with Data Descriptor", "The organisation of the file repository is consistent with the data registry of the DD. The internal identifier of the specimen (subjects and samples) matches the files."),
    ("File/folder organisation is logical", "The file/folder organisation is consistent and logical/understandable."),
    ("Licence PDF uploaded", "The correct licence pdf is uploaded."),
    ("Data Descriptor PDF uploaded", "The DataDescriptor pdf is uploaded. (At the validation stage the descriptor may exist only as .docx in the Collab drive; the PDF is then added to the bucket.)"),
    ("KG indexing complete", "If free, are files indexed in the KG?"),
    ("Embargo / HDG privacy settings correct", "If under embargo or HDG dataset, is the container/bucket kept private?"),
    ("Content types as expected", "Content types representing the file types available are added."),
    ("Content type patterns", "Additional (only check if applicable): are content type patterns correctly added?"),
    ("File bundles", "Additional (only check if applicable): are file bundles correctly added?"),
    ("Service links", "Additional (only check if applicable): are service links added to relevant files?"),
]

# the lists of a run, with the defaults that make them up
def _lists(run: "ValidationRun"):
    return [
        (run.data_descriptor_checks, "items", DEFAULT_TABLE3_ITEMS),
        (run.structure_checks, "items", DEFAULT_TABLE4_ITEMS),
        (run.kge_metadata_checks, "dataset_and_version", DEFAULT_TABLE5_DS_DSV_ITEMS),
        (run.kge_metadata_checks, "subjects", DEFAULT_TABLE5_SUBJECT_ITEMS),
        (run.kge_metadata_checks, "tissue_samples", DEFAULT_TABLE5_TISSUE_ITEMS),
        (run.kge_metadata_checks, "project", DEFAULT_TABLE5_PROJECT_ITEMS),
        (run.file_repository_checks, "items", DEFAULT_TABLE6_ITEMS),
    ]


def sync_checklist(run: "ValidationRun") -> None:
    """Bring a run's checklist in line with the form: items it lacks are added, descriptions filled in, and items the form no
    longer has are dropped unless the curator already answered or commented on them. Answers are kept."""
    for holder, attr, defaults in _lists(run):
        existing = {i.label: i for i in getattr(holder, attr)}
        merged = []
        for label, description in defaults:
            item = existing.pop(label, None) or CheckItem(label=label)
            item.description = description
            merged.append(item)
        merged += [i for i in existing.values() if i.answer != "PENDING" or i.comment.strip()]
        setattr(holder, attr, merged)


def new_validation_run(dataset_version_uuid: str = "") -> ValidationRun:
    run = ValidationRun(dataset_info=DatasetInfo(dataset_version_uuid=dataset_version_uuid))
    sync_checklist(run)
    return run
