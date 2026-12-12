"""Shipment report publishing and downloads."""

from urllib.parse import quote
from uuid import uuid4
from fastapi import APIRouter, Depends, HTTPException, Request
from .admin_lists import ListOptions, choice, listing, search
from .database import db, now, public
from .media import stream_media
from .schemas import ShipmentReportInput
from .security import admin_user

router = APIRouter()


@router.get("/api/shipment-reports")
def shipment_reports():
    return [
        {
            "id": r["id"],
            "title": r["title"],
            "date": r["date"],
            "url": f"/api/shipment-reports/{r['id']}/download",
        }
        for r in db.shipment_reports.find({"published": True})
        .sort("date", -1)
        .limit(100)
    ]


@router.get("/api/admin/shipment-reports")
def admin_shipment_reports(
    published: str = "", options: ListOptions = Depends(), user=Depends(admin_user)
):
    choice(published, ["true", "false"], "وضعیت انتشار")
    query = {**search(options.q, ["title"]), **options.dates("date", strings=True)}
    if published:
        query["published"] = published == "true"
    return listing(
        db.shipment_reports,
        query,
        options,
        sorts={"newest": ("date", -1), "oldest": ("date", 1)},
        legacy_limit=200,
    )


def validate_report(data):
    if not db.media.find_one(
        {"id": data.media_id, "type": "application/pdf", "deleted": {"$ne": True}}
    ):
        raise HTTPException(422, "یک فایل PDF از کتابخانه انتخاب کنید")


@router.post("/api/admin/shipment-reports", status_code=201)
def create_report(data: ShipmentReportInput, user=Depends(admin_user)):
    validate_report(data)
    report = {"id": str(uuid4()), **data.model_dump(), "created_at": now()}
    db.shipment_reports.insert_one(report)
    return public(report)


@router.put("/api/admin/shipment-reports/{report_id}")
def update_report(report_id: str, data: ShipmentReportInput, user=Depends(admin_user)):
    validate_report(data)
    if not db.shipment_reports.update_one(
        {"id": report_id}, {"$set": data.model_dump()}
    ).matched_count:
        raise HTTPException(404, "گزارش پیدا نشد")
    return public(db.shipment_reports.find_one({"id": report_id}))


@router.get("/api/shipment-reports/{report_id}/download")
def download_report(report_id: str, request: Request):
    report = db.shipment_reports.find_one({"id": report_id, "published": True})
    if not report:
        raise HTTPException(404, "گزارش پیدا نشد")
    media = db.media.find_one(
        {"id": report["media_id"], "type": "application/pdf", "deleted": {"$ne": True}}
    )
    if not media:
        raise HTTPException(404, "فایل پیدا نشد")
    response = stream_media(media, request)
    if response.status_code in (200, 206):
        filename = report["title"].strip().replace("/", "-").replace("\\", "-") or "shipment-report"
        if not filename.lower().endswith(".pdf"):
            filename += ".pdf"
        response.headers["Content-Disposition"] = (
            "attachment; filename=\"shipment-report.pdf\"; filename*=UTF-8''" + quote(filename, safe="")
        )
    return response
