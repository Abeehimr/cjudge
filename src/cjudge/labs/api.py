"""Lab routes with separate admin/student response contracts."""
from contextlib import contextmanager
from collections.abc import Iterator
from datetime import datetime
from decimal import Decimal
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import AwareDatetime, Field
import sqlalchemy as sa
from sqlalchemy.exc import IntegrityError
from starlette.concurrency import run_in_threadpool

from cjudge import identity, labs, tasks
from cjudge.labs import network, binding as lab_binding, files as lab_files
from cjudge.identity.api import CredentialOutput, StudentOutput, TAOutput, StrictModel, admin, admin_write, current, write_guard, COOKIE, no_store
from cjudge.tasks.api import bounded_body, json_input
from cjudge.tasks.grading import TaskConfig


def private(response: Response) -> None:
    no_store(response)


def student(account: dict = Depends(current)) -> dict:
    if account['role'] != 'student':
        raise HTTPException(403, 'Student access required')
    return account


def student_write(account: dict = Depends(write_guard)) -> dict:
    if account['role'] != 'student':
        raise HTTPException(403, 'Student access required')
    return account


admin_router = APIRouter(prefix='/api/admin/labs', dependencies=[Depends(admin), Depends(private)])
student_router = APIRouter(prefix='/api/labs', dependencies=[Depends(student), Depends(private)])


@admin_router.get('/{lab_id}/tas/{ta_id}')
def ta_detail(lab_id: UUID, ta_id: UUID, offset: int = Query(default=0, ge=0)) -> dict:
    with transaction() as conn:
        labs.find(conn, lab_id, shared=True)
        ta = conn.execute(sa.select(identity.accounts.c.id, identity.accounts.c.username,
            identity.accounts.c.name, identity.accounts.c.active, labs.ta_assignments.c.assigned_at)
            .join(labs.ta_assignments, labs.ta_assignments.c.ta_id == identity.accounts.c.id)
            .where(labs.ta_assignments.c.lab_id == lab_id, identity.accounts.c.id == ta_id,
                identity.accounts.c.role == 'ta')).mappings().first()
        if not ta:
            raise HTTPException(404, 'TA assignment not found')
        penalties = conn.execute(sa.select(identity.accounts.c.id, identity.accounts.c.roll_number,
            identity.accounts.c.name,
            sa.and_(labs.enrollments.c.frozen.is_(True), labs.enrollments.c.frozen_by == ta_id).label('frozen'),
            labs.enrollments.c.freeze_reason,
            sa.and_(labs.enrollments.c.cancelled.is_(True), labs.enrollments.c.cancelled_by == ta_id).label('cancelled'),
            labs.enrollments.c.cancel_reason)
            .join(labs.enrollments, labs.enrollments.c.account_id == identity.accounts.c.id)
            .where(labs.enrollments.c.lab_id == lab_id, sa.or_(
                sa.and_(labs.enrollments.c.frozen.is_(True), labs.enrollments.c.frozen_by == ta_id),
                sa.and_(labs.enrollments.c.cancelled.is_(True), labs.enrollments.c.cancelled_by == ta_id)))
            .order_by(identity.accounts.c.roll_number)).mappings().all()
        subject = identity.accounts.alias('subject')
        activity = conn.execute(sa.select(identity.audit_events.c.action, identity.audit_events.c.detail,
            identity.audit_events.c.created_at, subject.c.id.label('student_id'),
            subject.c.roll_number, subject.c.name)
            .outerjoin(subject, sa.and_(subject.c.id == identity.audit_events.c.subject_id,
                subject.c.role == 'student'))
            .where(identity.audit_events.c.actor_id == ta_id,
                identity.audit_events.c.detail['lab_id'].as_string() == str(lab_id))
            .order_by(identity.audit_events.c.created_at.desc(), identity.audit_events.c.id.desc())
            .offset(offset).limit(100)).mappings().all()
        return {'ta': dict(ta), 'penalties': [dict(row) for row in penalties],
            'activity': [dict(row) for row in activity]}


class TitleInput(StrictModel):
    title: str = Field(min_length=1, max_length=160, pattern=r'^[^\x00-\x1f]+$')
    strict_ip: bool = False


class VersionInput(StrictModel):
    version: int = Field(ge=1)


class BlockedIPsInput(VersionInput):
    blocked_ips: list[str] = Field(max_length=1000)


class EarlyFeedbackInput(VersionInput):
    visible: bool


class EditInput(TitleInput, VersionInput):
    pass


class TaskAssignmentInput(StrictModel):
    revision_id: UUID
    maximum_marks: Decimal = Field(gt=0, le=10000, max_digits=7, decimal_places=2)
    ta_maximum: Decimal | None = Field(default=None, ge=0, le=10000, max_digits=7, decimal_places=2)


class TaskInput(VersionInput):
    assignments: list[TaskAssignmentInput] = Field(max_length=100)


class EnrollmentInput(VersionInput):
    ids: list[UUID] = Field(min_length=1, max_length=1000)


class TAAssignmentsInput(VersionInput):
    ids: list[UUID] = Field(max_length=100)


class StudentInput(VersionInput):
    roll_number: str = Field(max_length=64)
    name: str = Field(max_length=120)


class ScheduleInput(VersionInput):
    starts_at: AwareDatetime | None = None
    ends_at: AwareDatetime


class DeadlineInput(VersionInput):
    ends_at: AwareDatetime
    action: Literal['extend', 'reopen']
    reason: str = Field(min_length=1, max_length=500)


class ReasonInput(StrictModel):
    reason: str = Field(min_length=1, max_length=500)


class MaximumInput(ReasonInput, VersionInput):
    maximum_marks: Decimal = Field(gt=0, le=10000, max_digits=7, decimal_places=2)


class TAMaximumInput(ReasonInput, VersionInput):
    ta_maximum: Decimal = Field(ge=0, le=10000, max_digits=7, decimal_places=2)


class StopInput(ReasonInput, VersionInput):
    pass


class FreezeInput(ReasonInput):
    frozen: bool


class CancellationInput(ReasonInput, VersionInput):
    cancelled: bool


class AnnouncementInput(StrictModel):
    body: str = Field(min_length=1, max_length=4000)


class LabSummary(StrictModel):
    id: UUID
    title: str
    starts_at: datetime | None
    ends_at: datetime | None
    phase: str
    server_time: datetime


class PublicTask(StrictModel):
    languages: list[str] = Field(default_factory=lambda: ['c11'])
    position: int
    revision_id: UUID
    previous_revision_ids: list[UUID] = []
    title: str
    statement: str
    banned_identifiers: list[str] = []
    maximum_marks: str
    cpu_seconds: float
    wall_seconds: float
    memory_mib: int
    stack_mib: int


class AssignedTask(StrictModel):
    position: int
    revision_id: UUID
    previous_revision_ids: list[UUID] = []
    task_id: UUID
    number: int
    maximum_marks: str | None = None
    ta_maximum: str | None = None
    config: TaskConfig


class PdfOutput(StrictModel):
    id: UUID
    name: str
    size: int


class AdminPdf(PdfOutput):
    active: bool
    replaces_id: UUID | None
    created_at: datetime


class AnnouncementOutput(StrictModel):
    id: UUID
    body: str
    created_at: datetime
    audience: str = 'Everyone'


class RosterOutput(StrictModel):
    id: UUID
    roll_number: str
    name: str
    frozen: bool
    freeze_reason: str | None
    frozen_by: UUID | None
    frozen_by_name: str | None
    cancelled: bool
    cancel_reason: str | None
    cancelled_by: UUID | None
    cancelled_by_name: str | None
    bound_ip: str | None
    last_ip: str | None
    ip_changed: bool
    bound_at: datetime | None


class AdminLab(LabSummary):
    scoreboard_visible: bool
    early_feedback_visible: bool
    version: int
    strict_ip: bool
    blocked_ips: list[str]
    compiler_feedback: str
    first_released_at: datetime | None
    reveal_results: bool
    archived_at: datetime | None
    tasks: list[AssignedTask]
    pdfs: list[AdminPdf]
    students: list[RosterOutput]
    tas: list[TAOutput]
    announcements: list[AnnouncementOutput]


class StudentLab(LabSummary):
    strict_ip: bool
    scoreboard_visible: bool
    early_feedback_visible: bool
    results_visible: bool
    frozen: bool
    cancelled: bool
    cancel_reason: str | None
    tasks: list[PublicTask]
    pdfs: list[PdfOutput]
    announcements: list[AnnouncementOutput]
    admission: dict


@contextmanager
def transaction() -> Iterator[sa.Connection]:
    try:
        with identity.engine().begin() as conn:
            yield conn
    except labs.LabError as exc:
        raise HTTPException(exc.status, str(exc)) from exc
    except IntegrityError as exc:
        error = labs.overlap_error(exc)
        raise HTTPException(error.status, str(error)) from exc
    except RuntimeError as exc:
        raise HTTPException(503, 'Credentials unavailable') from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


def summary(conn: sa.Connection, lab: dict, timestamp: datetime | None = None) -> dict:
    timestamp = timestamp or labs.now(conn)
    return {key: lab[key] for key in ('id', 'title', 'starts_at', 'ends_at')} | {
        'phase': labs.phase(lab, timestamp), 'server_time': timestamp}


def snapshot(conn: sa.Connection, lab: dict, enrollment: dict | None = None) -> dict:
    from cjudge.submissions import batches
    previous = {}
    for item in conn.execute(sa.select(batches.c.task_id, batches.c.base_revision_id).where(batches.c.lab_id == lab['id'])).all():
        previous.setdefault(item.task_id, []).append(item.base_revision_id)
    admin_view = enrollment is None
    scoreboard_visible = lab['scoreboard_visible']
    assigned = labs.task_rows(conn, lab['id'])
    pdf_query = sa.select(labs.pdfs).where(labs.pdfs.c.lab_id == lab['id'])
    if not admin_view:
        pdf_query = pdf_query.where(labs.pdfs.c.active)
    pdf_rows = [dict(row) for row in conn.execute(pdf_query.order_by(labs.pdfs.c.created_at, labs.pdfs.c.id)).mappings()]
    message_query = sa.select(labs.announcements, identity.accounts.c.roll_number, identity.accounts.c.name).outerjoin(
        identity.accounts, identity.accounts.c.id == labs.announcements.c.recipient_id).where(labs.announcements.c.lab_id == lab['id'])
    if not admin_view:
        message_query = message_query.where(sa.or_(labs.announcements.c.recipient_id.is_(None),
            labs.announcements.c.recipient_id == enrollment['account_id']))
    messages = []
    for row in conn.execute(message_query.order_by(labs.announcements.c.created_at, labs.announcements.c.id)).mappings():
        audience = 'Everyone' if row['recipient_id'] is None else f"Only {row['roll_number']} · {row['name']}" if admin_view else 'Only you'
        messages.append(dict(row, audience=audience))
    result = summary(conn, lab) | {'pdfs': [{key: row[key] for key in (AdminPdf if admin_view else PdfOutput).model_fields}
                                          for row in pdf_rows],
        'announcements': [{key: row[key] for key in AnnouncementOutput.model_fields} for row in messages]}
    if admin_view:
        frozen_actor = identity.accounts.alias('frozen_actor')
        cancelled_actor = identity.accounts.alias('cancelled_actor')
        roster = conn.execute(sa.select(identity.accounts.c.id, identity.accounts.c.roll_number, identity.accounts.c.name,
            *[labs.enrollments.c[key] for key in RosterOutput.model_fields if key not in ('id', 'roll_number', 'name', 'frozen_by_name', 'cancelled_by_name')],
            frozen_actor.c.name.label('frozen_by_name'), cancelled_actor.c.name.label('cancelled_by_name'))
            .join(labs.enrollments, identity.accounts.c.id == labs.enrollments.c.account_id)
            .outerjoin(frozen_actor, frozen_actor.c.id == labs.enrollments.c.frozen_by)
            .outerjoin(cancelled_actor, cancelled_actor.c.id == labs.enrollments.c.cancelled_by)
            .where(labs.enrollments.c.lab_id == lab['id']).order_by(identity.accounts.c.roll_number)).mappings()
        tas = conn.execute(sa.select(identity.accounts.c.id, identity.accounts.c.username, identity.accounts.c.name,
            identity.accounts.c.active).join(labs.ta_assignments, identity.accounts.c.id == labs.ta_assignments.c.ta_id)
            .where(labs.ta_assignments.c.lab_id == lab['id']).order_by(identity.accounts.c.username)).mappings()
        result.update(version=lab['version'], blocked_ips=lab['blocked_ips'], strict_ip=lab['strict_ip'], compiler_feedback=lab['compiler_feedback'], first_released_at=lab['first_released_at'], reveal_results=lab['reveal_results'], archived_at=lab['archived_at'],
            students=[dict(row) for row in roster], tas=[dict(row) for row in tas], tasks=[{'position': row['position'], 'revision_id': row['id'],
                'previous_revision_ids': previous.get(row['task_id'], []),
                'task_id': row['task_id'], 'number': row['number'], 'maximum_marks': f"{row['maximum_marks']:.2f}",
                'ta_maximum': f"{row['ta_maximum']:.2f}",
                'config': row['config']} for row in assigned])
    else:
        public_tasks = []
        for row in assigned:
            config = TaskConfig.model_validate(row['config']).model_dump(mode='json')
            public_tasks.append({'position': row['position'], 'revision_id': row['id'],
                'previous_revision_ids': previous.get(row['task_id'], []),
                **{key: f"{row['maximum_marks']:.2f}" if key == 'maximum_marks' else config[key]
                   for key in PublicTask.model_fields if key not in ('position', 'revision_id', 'previous_revision_ids')}})
        from cjudge.submissions.service import allowance
        result.update(strict_ip=lab['strict_ip'], results_visible=bool(lab['first_released_at'] and lab['reveal_results']), frozen=enrollment['frozen'],
            cancelled=enrollment['cancelled'], cancel_reason=enrollment['cancel_reason'], tasks=public_tasks,
            admission=allowance(conn, lab, enrollment))
    result['scoreboard_visible'] = scoreboard_visible
    result['early_feedback_visible'] = lab['early_feedback_visible']
    return result


def student_access(conn: sa.Connection, lab_id: UUID, account: dict, request: Request,
                   enter: bool = False, readonly: bool = False) -> tuple[dict, dict, str | None]:
    readonly = readonly and not enter
    lab = labs.find(conn, lab_id, shared=True, lock=not readonly)
    if lab['archived_at']:
        raise labs.LabError(404, 'Lab not found')
    row, token = lab_binding.access(conn, lab, account['id'], request.cookies.get(COOKIE),
        request.cookies.get(lab_binding.cookie_name(lab_id)), lab_binding.client_ip(request), enter=enter, readonly=readonly)
    if not readonly and lab['strict_ip']:
        now = labs.now(conn)
        if labs.phase(lab, now) == 'Running':
            network.contact(conn, lab_id, account['id'], row['bound_ip'], now)
    return lab, row, token


@admin_router.get('', response_model=list[LabSummary])
def list_admin_labs(offset: int = Query(default=0, ge=0)):
    with transaction() as conn:
        timestamp = labs.now(conn)
        return [summary(conn, dict(row), timestamp) for row in conn.execute(sa.select(labs.labs)
            .order_by(labs.labs.c.created_at.desc(), labs.labs.c.id).offset(offset).limit(100)).mappings()]


@admin_router.get('/task-options', response_model=list[AssignedTask])
def task_options(offset: int = Query(default=0, ge=0), task_id: UUID | None = None):
    with transaction() as conn:
        query = sa.select(tasks.revisions)
        if task_id is not None:
            query = query.where(tasks.revisions.c.task_id == task_id)
        else:
            latest = sa.select(tasks.revisions.c.id, sa.func.row_number().over(
                partition_by=tasks.revisions.c.task_id, order_by=tasks.revisions.c.number.desc()).label('rank')).subquery()
            query = query.where(tasks.revisions.c.id.in_(sa.select(latest.c.id).where(latest.c.rank == 1)))
        rows = conn.execute(query.order_by(tasks.revisions.c.number.desc() if task_id else tasks.revisions.c.created_at.desc(),
                            tasks.revisions.c.id).offset(offset).limit(100)).mappings()
        return [{'position': 0, 'revision_id': row['id'], 'task_id': row['task_id'], 'number': row['number'],
                 'maximum_marks': None, 'config': row['config']} for row in rows]


@admin_router.post('', response_model=AdminLab, status_code=201)
async def create_lab(request: Request, actor: dict = Depends(admin_write)):
    body = await json_input(request, TitleInput)
    if not body.title.strip():
        raise HTTPException(400, 'Title cannot be blank')
    def create():
        with transaction() as conn:
            return snapshot(conn, labs.create(conn, body.title.strip(), body.strict_ip, actor['id']))
    return await run_in_threadpool(create)


@admin_router.get('/{lab_id}', response_model=AdminLab)
def admin_lab(lab_id: UUID):
    with transaction() as conn:
        return snapshot(conn, labs.find(conn, lab_id, shared=True))


@admin_router.put('/{lab_id}/blocked-ips', response_model=AdminLab)
async def blocked_ips(lab_id: UUID, request: Request, actor: dict = Depends(admin_write)):
    body = await json_input(request, BlockedIPsInput)
    def change():
        with transaction() as conn:
            addresses = lab_binding.normalize_blocked_ips(body.blocked_ips)
            lab = labs.find(conn, lab_id, body.version)
            return snapshot(conn, labs.changed(conn, lab, actor['id'], 'lab_blocked_ips_updated',
                blocked_ips=addresses))
    return await run_in_threadpool(change)


@admin_router.put('/{lab_id}/early-feedback/visibility', response_model=AdminLab)
async def early_feedback_visibility(lab_id: UUID, request: Request, actor: dict = Depends(admin_write)):
    body = await json_input(request, EarlyFeedbackInput)
    def change():
        with transaction() as conn:
            lab = labs.find(conn, lab_id, body.version)
            return snapshot(conn, labs.changed(conn, lab, actor['id'], 'lab_early_feedback_visibility',
                message=f'Early passed/total and marks feedback {"enabled" if body.visible else "disabled"}.',
                early_feedback_visible=body.visible))
    return await run_in_threadpool(change)


@admin_router.put('/{lab_id}', response_model=AdminLab)
async def edit_lab(lab_id: UUID, request: Request, actor: dict = Depends(admin_write)):
    body = await json_input(request, EditInput)
    if not body.title.strip():
        raise HTTPException(400, 'Title cannot be blank')
    def edit():
        with transaction() as conn:
            lab = labs.find(conn, lab_id, body.version)
            labs.setup_open(lab, labs.now(conn))
            return snapshot(conn, labs.changed(conn, lab, actor['id'], 'lab_edited', title=body.title.strip(), strict_ip=body.strict_ip))
    return await run_in_threadpool(edit)


@admin_router.put('/{lab_id}/tasks', response_model=AdminLab)
async def assign_tasks(lab_id: UUID, request: Request, actor: dict = Depends(admin_write)):
    body = await json_input(request, TaskInput)
    def assign():
        with transaction() as conn:
            return snapshot(conn, labs.set_tasks(conn, labs.find(conn, lab_id, body.version),
                [item.model_dump() for item in body.assignments], actor['id']))
    return await run_in_threadpool(assign)


@admin_router.put('/{lab_id}/tasks/{task_id}/maximum', response_model=AdminLab)
async def task_maximum(lab_id: UUID, task_id: UUID, request: Request, actor: dict = Depends(admin_write)):
    body = await json_input(request, MaximumInput)
    def change():
        with transaction() as conn:
            lab = labs.find(conn, lab_id, body.version)
            return snapshot(conn, labs.change_maximum(conn, lab, task_id, body.maximum_marks,
                body.reason, actor['id']))
    return await run_in_threadpool(change)


@admin_router.put('/{lab_id}/tasks/{task_id}/ta-maximum', response_model=AdminLab)
async def task_ta_maximum(lab_id: UUID, task_id: UUID, request: Request, actor: dict = Depends(admin_write)):
    from cjudge.labs import ta_reviews
    body = await json_input(request, TAMaximumInput)
    def change():
        with transaction() as conn:
            lab = labs.find(conn, lab_id, body.version)
            labs.editable(lab)
            row = next((item for item in labs.task_rows(conn, lab_id) if item['task_id'] == task_id), None)
            if row is None:
                raise labs.LabError(404, 'Assigned task not found')
            if row['ta_maximum'] == body.ta_maximum:
                raise labs.LabError(409, 'TA maximum unchanged')
            if lab['first_released_at'] and (not row['ta_maximum'] or not body.ta_maximum):
                raise labs.LabError(409, 'Enabled TA tasks are fixed after release')
            if not body.ta_maximum and conn.execute(sa.select(ta_reviews.marks.c.student_id).where(
                ta_reviews.marks.c.lab_id == lab_id, ta_reviews.marks.c.task_id == task_id).limit(1)).first():
                raise labs.LabError(409, 'Cannot disable a task with saved TA marks')
            if not body.reason.strip():
                raise labs.LabError(400, 'Reason required')
            conn.execute(sa.update(labs.assignments).where(labs.assignments.c.lab_id == lab_id,
                labs.assignments.c.position == row['position']).values(ta_maximum=body.ta_maximum))
            conn.execute(sa.update(ta_reviews.reviews).where(ta_reviews.reviews.c.lab_id == lab_id)
                .values(version=ta_reviews.reviews.c.version + 1))
            identity.audit(conn, 'lab_task_ta_maximum_changed', actor['id'], detail={
                'lab_id': str(lab_id), 'task_id': str(task_id), 'old': str(row['ta_maximum']),
                'new': str(body.ta_maximum), 'reason': body.reason.strip()})
            return snapshot(conn, labs.changed(conn, lab, actor['id'], 'lab_task_ta_maximum_changed',
                message=f"TA maximum for {row['config']['title']} changed to {body.ta_maximum:.2f}. Reason: {body.reason.strip()}"))
    return await run_in_threadpool(change)


@admin_router.post('/{lab_id}/students', response_model=AdminLab)
async def enroll_students(lab_id: UUID, request: Request, actor: dict = Depends(admin_write)):
    body = await json_input(request, EnrollmentInput)
    def enroll():
        with transaction() as conn:
            return snapshot(conn, labs.enroll(conn, labs.find(conn, lab_id, body.version), body.ids, actor['id']))
    return await run_in_threadpool(enroll)


@admin_router.post('/{lab_id}/students/manual', response_model=AdminLab)
async def manual_student(lab_id: UUID, request: Request, actor: dict = Depends(admin_write)):
    body = await json_input(request, StudentInput)
    def enroll():
        with transaction() as conn:
            lab = labs.find(conn, lab_id, body.version)
            rows = [(identity.normalize_roll(body.roll_number), identity.normalize_name(body.name))]
            report = labs.import_roster(conn, lab, rows, actor['id'])
            result = snapshot(conn, labs.find(conn, lab_id))
            if report['name_mismatches']:
                raise labs.LabError(409, 'Existing student name differs; enroll the existing account or edit its name first')
            return result
    return await run_in_threadpool(enroll)


@admin_router.post('/{lab_id}/students/import')
async def import_students(lab_id: UUID, request: Request, version: int = Query(ge=1), actor: dict = Depends(admin_write)):
    if request.headers.get('content-type', '').split(';')[0] != 'text/csv':
        raise HTTPException(415, 'CSV required')
    payload = await bounded_body(request, 1024 * 1024)
    def enroll():
        with transaction() as conn:
            return labs.import_roster(conn, labs.find(conn, lab_id, version), identity.parse_csv(payload, extra_columns=True), actor['id'], partial=True)
    return await run_in_threadpool(enroll)


class RemovalPreview(StrictModel):
    version: int
    students: list[StudentOutput]


@admin_router.post('/{lab_id}/students/removal-preview', response_model=RemovalPreview)
async def preview_removal(lab_id: UUID, request: Request, version: int = Query(ge=1), actor: dict = Depends(admin_write)):
    from cjudge.labs.roster import parse_removal_csv
    if request.headers.get('content-type', '').split(';')[0] != 'text/csv':
        raise HTTPException(415, 'CSV required')
    payload = await bounded_body(request, 1024 * 1024)
    def preview():
        with transaction() as conn:
            lab = labs.find(conn, lab_id, version)
            labs.editable(lab)
            labs.setup_open(lab, labs.now(conn))
            rolls = parse_removal_csv(payload)
            students = list(conn.execute(sa.select(identity.accounts.c.id, identity.accounts.c.roll_number,
                identity.accounts.c.name, identity.accounts.c.active).join(labs.enrollments,
                labs.enrollments.c.account_id == identity.accounts.c.id).where(labs.enrollments.c.lab_id == lab_id,
                identity.accounts.c.roll_number.in_(rolls)).order_by(identity.accounts.c.roll_number)).mappings())
            found = {row['roll_number'] for row in students}
            missing = [roll for roll in rolls if roll not in found]
            if missing:
                raise labs.LabError(400, 'Unknown or unenrolled roll numbers: ' + ', '.join(missing[:10]))
            return {'version': lab['version'], 'students': students}
    return await run_in_threadpool(preview)


class RemovalInput(VersionInput):
    ids: list[UUID] = Field(min_length=1, max_length=1000)


@admin_router.post('/{lab_id}/students/remove', response_model=AdminLab)
async def remove_students(lab_id: UUID, request: Request, actor: dict = Depends(admin_write)):
    body = await json_input(request, RemovalInput)
    def remove():
        with transaction() as conn:
            return snapshot(conn, labs.remove_students(conn, labs.find(conn, lab_id, body.version), body.ids, actor['id']))
    return await run_in_threadpool(remove)


@admin_router.delete('/{lab_id}/students/{account_id}', response_model=AdminLab)
def remove_student(lab_id: UUID, account_id: UUID, version: int = Query(ge=1), actor: dict = Depends(admin_write)):
    with transaction() as conn:
        return snapshot(conn, labs.remove_student(conn, labs.find(conn, lab_id, version), account_id, actor['id']))


@admin_router.put('/{lab_id}/tas', response_model=AdminLab)
def assign_tas(lab_id: UUID, body: TAAssignmentsInput, actor: dict = Depends(admin_write)) -> dict:
    if len(body.ids) != len(set(body.ids)):
        raise HTTPException(400, 'Duplicate TA selection')
    with transaction() as conn:
        lab = labs.find(conn, lab_id, body.version)
        labs.editable(lab)
        old = set(conn.execute(sa.select(labs.ta_assignments.c.ta_id).where(
            labs.ta_assignments.c.lab_id == lab_id)).scalars())
        new = set(body.ids)
        adding = new - old
        valid = conn.execute(sa.select(identity.accounts.c.id).where(identity.accounts.c.id.in_(adding),
            identity.accounts.c.role == 'ta', identity.accounts.c.active)).scalars().all()
        if len(valid) != len(adding):
            raise labs.LabError(400, 'Select active TA accounts only')
        if old == new:
            raise labs.LabError(409, 'TA assignments already match')
        if old - new:
            from cjudge.labs import ta_reviews
            blocked = conn.execute(sa.select(ta_reviews.reviews.c.student_id).where(
                ta_reviews.reviews.c.lab_id == lab_id,
                ta_reviews.reviews.c.owner_id.in_(old - new),
                ta_reviews.reviews.c.finalized_at.is_(None)).limit(1)).first()
            if blocked:
                raise labs.LabError(409, 'Release or transfer unfinished TA reviews first')
            conn.execute(sa.delete(labs.ta_assignments).where(labs.ta_assignments.c.lab_id == lab_id,
                labs.ta_assignments.c.ta_id.in_(old - new)))
        if new - old:
            conn.execute(sa.insert(labs.ta_assignments), [{'lab_id': lab_id, 'ta_id': ta_id} for ta_id in new - old])
        conn.execute(sa.update(labs.labs).where(labs.labs.c.id == lab_id).values(version=lab['version'] + 1))
        identity.audit(conn, 'lab_tas_assigned', actor['id'], detail={
            'lab_id': str(lab_id), 'added': [str(id) for id in new - old], 'removed': [str(id) for id in old - new]})
        for ta_id in old ^ new:
            labs.notify(conn, account_id=ta_id)
        return snapshot(conn, labs.find(conn, lab_id))


@admin_router.post('/{lab_id}/students/{account_id}/freeze', status_code=204)
async def freeze_student(lab_id: UUID, account_id: UUID, request: Request, actor: dict = Depends(admin_write)):
    body = await json_input(request, FreezeInput)
    if not body.reason.strip():
        raise HTTPException(400, 'Reason required')
    def freeze():
        with transaction() as conn:
            labs.freeze(conn, labs.find(conn, lab_id, shared=True), account_id, body.frozen, body.reason.strip(), actor['id'])
    await run_in_threadpool(freeze)


@admin_router.put('/{lab_id}/students/{account_id}/cancellation', status_code=204)
async def cancel_student(lab_id: UUID, account_id: UUID, request: Request, actor: dict = Depends(admin_write)):
    body = await json_input(request, CancellationInput)
    if not body.reason.strip():
        raise HTTPException(400, 'Reason required')
    def change():
        with transaction() as conn:
            labs.set_cancelled(conn, labs.find(conn, lab_id, body.version), account_id,
                               body.cancelled, body.reason.strip(), actor['id'])
    await run_in_threadpool(change)


@admin_router.post('/{lab_id}/students/{account_id}/release', response_model=CredentialOutput)
async def release_binding(lab_id: UUID, account_id: UUID, request: Request, actor: dict = Depends(admin_write)):
    body = await json_input(request, ReasonInput)
    if not body.reason.strip():
        raise HTTPException(400, 'Reason required')
    def release():
        with transaction() as conn:
            return lab_binding.release(conn, labs.find(conn, lab_id, shared=True), account_id, body.reason.strip(), actor['id'])
    try:
        return await run_in_threadpool(release)
    except RuntimeError as exc:
        raise HTTPException(503, 'Credentials unavailable') from exc


@admin_router.post('/{lab_id}/schedule', response_model=AdminLab)
async def schedule_lab(lab_id: UUID, request: Request, actor: dict = Depends(admin_write)):
    body = await json_input(request, ScheduleInput)
    def schedule():
        with transaction() as conn:
            return snapshot(conn, labs.schedule(conn, labs.find(conn, lab_id, body.version), body.starts_at, body.ends_at, actor['id']))
    return await run_in_threadpool(schedule)


@admin_router.post('/{lab_id}/deadline', response_model=AdminLab)
async def change_deadline(lab_id: UUID, request: Request, actor: dict = Depends(admin_write)):
    body = await json_input(request, DeadlineInput)
    if not body.reason.strip():
        raise HTTPException(400, 'Reason required')
    def change():
        with transaction() as conn:
            return snapshot(conn, labs.deadline(conn, labs.find(conn, lab_id, body.version), body.ends_at,
                            body.action, body.reason.strip(), actor['id']))
    return await run_in_threadpool(change)


@admin_router.post('/{lab_id}/pdfs', response_model=AdminLab)
async def upload_pdf(lab_id: UUID, request: Request, name: str = Query(min_length=1, max_length=160, pattern=r'^[^\x00-\x1f]+$'),
                     version: int = Query(ge=1), replaces: UUID | None = None, actor: dict = Depends(admin_write)):
    if request.headers.get('content-type', '').split(';')[0] != 'application/pdf':
        raise HTTPException(415, 'PDF required')
    payload = await bounded_body(request, lab_files.MAX_PDF)
    def upload():
        with transaction() as conn:
            return snapshot(conn, lab_files.upload(conn, labs.find(conn, lab_id, version), payload, name, actor['id'], replaces))
    return await run_in_threadpool(upload)


@admin_router.delete('/{lab_id}/pdfs/{pdf_id}', response_model=AdminLab)
def remove_pdf(lab_id: UUID, pdf_id: UUID, version: int = Query(ge=1), actor: dict = Depends(admin_write)):
    with transaction() as conn:
        return snapshot(conn, lab_files.remove(conn, labs.find(conn, lab_id, version), pdf_id, actor['id']))


def pdf_response(data: bytes, pdf_id: UUID) -> Response:
    return Response(data, media_type='application/pdf', headers={'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff', 'Content-Disposition': f'attachment; filename="{pdf_id}.pdf"'})


@admin_router.get('/{lab_id}/pdfs/{pdf_id}')
def admin_pdf(lab_id: UUID, pdf_id: UUID):
    with transaction() as conn:
        labs.find(conn, lab_id, shared=True)
        return pdf_response(lab_files.read(conn, lab_id, pdf_id, active_only=False), pdf_id)


@admin_router.post('/{lab_id}/announcements', response_model=AdminLab)
async def post_announcement(lab_id: UUID, request: Request, actor: dict = Depends(admin_write)):
    body = await json_input(request, AnnouncementInput)
    if not body.body.strip():
        raise HTTPException(400, 'Announcement cannot be blank')
    def post():
        with transaction() as conn:
            lab = labs.find(conn, lab_id, shared=True)
            labs.editable(lab)
            labs.announce(conn, lab_id, body.body.strip(), actor['id'])
            return snapshot(conn, lab)
    return await run_in_threadpool(post)


@student_router.get('', response_model=list[LabSummary])
def assigned_labs(account: dict = Depends(student)):
    with transaction() as conn:
        timestamp = labs.now(conn)
        rows = conn.execute(sa.select(labs.labs).join(labs.enrollments, labs.labs.c.id == labs.enrollments.c.lab_id)
            .where(labs.enrollments.c.account_id == account['id'], labs.labs.c.starts_at.is_not(None),
                labs.labs.c.archived_at.is_(None))
            .order_by(labs.labs.c.starts_at.desc())).mappings()
        return [summary(conn, dict(row), timestamp) for row in rows]


@student_router.post('/{lab_id}/enter', response_model=StudentLab)
def enter_lab(lab_id: UUID, request: Request, response: Response, account: dict = Depends(student_write)):
    with transaction() as conn:
        lab, row, token = student_access(conn, lab_id, account, request, enter=True)
        result = snapshot(conn, lab, row)
    if token:
        response.set_cookie(lab_binding.cookie_name(lab_id), token, max_age=lab_binding.COOKIE_DAYS * 86400,
            secure=True, httponly=True, samesite='lax', path=f'/api/labs/{lab_id}')
    return result


@student_router.get('/{lab_id}', response_model=StudentLab)
def student_lab(lab_id: UUID, request: Request, account: dict = Depends(student)):
    with transaction() as conn:
        lab, row, _ = student_access(conn, lab_id, account, request, readonly=True)
        return snapshot(conn, lab, row)


@student_router.get('/{lab_id}/pdfs/{pdf_id}')
def student_pdf(lab_id: UUID, pdf_id: UUID, request: Request, account: dict = Depends(student)):
    with transaction() as conn:
        student_access(conn, lab_id, account, request, readonly=True)
        return pdf_response(lab_files.read(conn, lab_id, pdf_id, active_only=True), pdf_id)


@student_router.get('/{lab_id}/events')
async def lab_events(lab_id: UUID, request: Request, account: dict = Depends(student)):
    import asyncio
    import time
    from starlette.responses import StreamingResponse
    from cjudge.events import hub
    from cjudge.identity.api import same_origin
    # EventSource sends Origin for cross-origin requests; same-origin clients may omit it.
    if request.headers.get('origin') is not None:
        same_origin(request)
    def authorize():
        with transaction() as conn:
            lab, _, _ = student_access(conn, lab_id, account, request, readonly=True)
            return lab['strict_ip'], conn.execute(sa.select(identity.sessions.c.expires_at).where(
                identity.sessions.c.token_hash == identity.token_digest(request.cookies[COOKIE]))).scalar_one()
    strict, expires = await run_in_threadpool(authorize)
    if not hub.available:
        raise HTTPException(503, 'Live connection unavailable; reconnect shortly')
    if len(hub.clients) >= 512 or sum(member == str(account['id']) for _, member in hub.clients.values()) >= 5:
        raise HTTPException(429, 'Too many live connections; close another lab tab')
    # Subscription registration precedes initial refresh, closing the snapshot/subscription gap.
    remaining = max(0, (expires - identity.now()).total_seconds())
    expires_clock = time.monotonic() + remaining
    async def stream():
        try:
            async with hub.subscribe(lab_id, account['id']) as queue:
                yield 'event: refresh\ndata: {}\n\n'
                while not await request.is_disconnected():
                    remaining = expires_clock - time.monotonic()
                    if remaining <= 0:
                        yield 'event: denied\ndata: {"detail":"Login required"}\n\n'
                        return
                    try:
                        await asyncio.wait_for(queue.get(), timeout=min(10 if strict else 25, remaining))
                    except TimeoutError:
                        # Wake throttled background tabs without reloading lab data.
                        yield 'event: contact\ndata: {}\n\n' if strict else ': keepalive\n\n'
                        continue
                    if not hub.available:
                        yield 'event: reconnect\ndata: {}\n\n'
                        return
                    try:
                        await run_in_threadpool(authorize)
                    except HTTPException:
                        yield 'event: denied\ndata: {"detail":"Lab access changed; sign in or enter again"}\n\n'
                        return
                    yield 'event: refresh\ndata: {}\n\n'
        except RuntimeError:
            yield 'event: reconnect\ndata: {}\n\n'
    return StreamingResponse(stream(), media_type='text/event-stream', headers={'Cache-Control': 'no-store',
        'X-Accel-Buffering': 'no', 'X-Content-Type-Options': 'nosniff'})


@admin_router.post('/{lab_id}/stop', response_model=AdminLab)
async def stop_lab(lab_id: UUID, request: Request, actor: dict = Depends(admin_write)):
    body = await json_input(request, StopInput)
    def perform():
        with transaction() as conn:
            return snapshot(conn, labs.stop(conn, labs.find(conn, lab_id, body.version), body.reason, actor['id']))
    return await run_in_threadpool(perform)


class RevealInput(StopInput):
    enabled: bool
    acknowledge_reuse: bool = False


@admin_router.get('/{lab_id}/release-warnings')
def release_warnings(lab_id: UUID, revision_id: UUID | None = None):
    from cjudge.labs import release
    with transaction() as conn:
        labs.find(conn, lab_id, shared=True)
        return release.reuse(conn, lab_id, revision_id)


@admin_router.post('/{lab_id}/results', response_model=AdminLab)
async def results(lab_id: UUID, request: Request, actor: dict = Depends(admin_write)):
    from cjudge.labs import release
    body = await json_input(request, RevealInput)
    def perform():
        with transaction() as conn:
            lab = labs.find(conn, lab_id, body.version)
            return snapshot(conn, release.reveal(conn, lab, body.enabled, body.acknowledge_reuse, actor['id'], body.reason))
    return await run_in_threadpool(perform)


@admin_router.post('/{lab_id}/archive', response_model=AdminLab)
async def archive_lab(lab_id: UUID, request: Request, actor: dict = Depends(admin_write)):
    from cjudge.labs import release
    body = await json_input(request, StopInput)
    def perform():
        with transaction() as conn:
            return snapshot(conn, release.archive(conn, labs.find(conn, lab_id, body.version), actor['id'], body.reason))
    return await run_in_threadpool(perform)


@student_router.post('/{lab_id}/heartbeat', status_code=204)
def heartbeat(lab_id: UUID, request: Request, account: dict = Depends(student_write)) -> None:
    with transaction() as conn:
        # Common path only touches presence. Recheck all other cases via binding.access.
        token = request.cookies.get(lab_binding.cookie_name(lab_id), '')
        if token and len(token) <= 128 and conn.execute(sa.text("""
            UPDATE lab_presence p SET seen=statement_timestamp()
            FROM lab_enrollments e JOIN labs l ON l.id=e.lab_id
            WHERE p.lab_id=:lab AND p.account_id=:student
              AND (e.lab_id,e.account_id)=(p.lab_id,p.account_id)
              AND e.binding_hash=:binding AND e.bound_ip=:ip AND e.network_locked_at IS NULL
              AND NOT (l.blocked_ips::jsonb ? :ip) AND l.strict_ip
              AND l.archived_at IS NULL AND l.first_released_at IS NULL
              AND statement_timestamp() >= l.starts_at AND statement_timestamp() < l.ends_at
              AND p.seen > statement_timestamp() - interval '30 seconds'
              AND p.seen < statement_timestamp()
            RETURNING p.seen
        """), dict(lab=lab_id, student=account['id'], binding=identity.token_digest(token),
                   ip=lab_binding.normalized_ip(lab_binding.client_ip(request)))).first():
            # Only a replaceable presence timestamp changed. Keep incident commits durable.
            conn.exec_driver_sql("SET LOCAL synchronous_commit = off")
            return
        lab, row, _ = student_access(conn, lab_id, account, request, readonly=True)
        now = labs.now(conn)
        if lab['strict_ip'] and labs.phase(lab, now) == 'Running':
            network.contact(conn, lab_id, account['id'], row['bound_ip'], now)


@admin_router.post('/{lab_id}/students/{student_id}/unlock', status_code=204)
async def unlock(lab_id: UUID, student_id: UUID, request: Request, actor: dict = Depends(admin_write)):
    body = await json_input(request, ReasonInput)
    if not body.reason.strip():
        raise HTTPException(400, 'Reason required')

    def change():
        with transaction() as conn:
            labs.editable(labs.find(conn, lab_id, shared=True))
            if not labs.enrollment(conn, lab_id, student_id)['network_locked_at']:
                raise labs.LabError(409, 'Student is not locked')
            conn.execute(sa.update(labs.enrollments).where(labs.enrollments.c.lab_id == lab_id,
                labs.enrollments.c.account_id == student_id).values(network_locked_at=None))
            identity.audit(conn, 'network_unlocked', actor['id'], student_id,
                           detail={'lab_id': str(lab_id), 'reason': body.reason.strip()})
            network.notify(conn)
            labs.notify(conn, account_id=student_id)
    await run_in_threadpool(change)


@admin_router.get('/{lab_id}/network')
def network_status(lab_id: UUID, student_id: UUID | None = None, offset: int = Query(0, ge=0)) -> dict:
    with transaction() as conn:
        lab = labs.find(conn, lab_id, lock=False)
        rows = conn.execute(sa.text("""
            WITH gaps AS (
                SELECT account_id, seen, resumed, alerted,
                  count(*) OVER (PARTITION BY account_id ORDER BY seen
                    RANGE BETWEEN interval '15 minutes' PRECEDING AND CURRENT ROW) AS repeats
                FROM lab_gaps WHERE lab_id=:lab
            ), summary AS (
                SELECT account_id, bool_or(alerted OR repeats >= 3) AS review,
                  max(seen) FILTER (WHERE resumed IS NULL) AS missing_since
                FROM gaps GROUP BY account_id
            )
            SELECT e.account_id, e.network_locked_at AS locked, e.bound_ip AS original,
              p.seen, s.review, coalesce(p.seen=s.missing_since,false) AS missing,
              (SELECT detail->>'ip' FROM audit_events a WHERE a.action='network_locked'
                AND a.subject_id=e.account_id AND a.detail->>'lab_id'=CAST(:lab AS text)
                AND e.network_locked_at IS NOT NULL ORDER BY a.id DESC LIMIT 1) AS changed
            FROM lab_enrollments e LEFT JOIN lab_presence p USING (lab_id,account_id)
            LEFT JOIN summary s USING (account_id) WHERE e.lab_id=:lab
        """), {'lab':lab_id}).mappings()
        running = labs.phase(lab, labs.now(conn)) == 'Running'
        members = {str(r['account_id']): dict(r, seen=r['seen'] if running else None) for r in rows}
        outage = conn.execute(sa.text("""
            SELECT max(seen) FROM (
                SELECT seen, count(*) OVER (ORDER BY seen RANGE BETWEEN
                    interval '30 seconds' PRECEDING AND CURRENT ROW) AS affected
                FROM lab_gaps WHERE lab_id=:lab
            ) clusters WHERE affected >= 5
        """), {'lab':lab_id}).scalar()
        history = []
        if student_id:
            labs.enrollment(conn, lab_id, student_id, lock=False)
            history = [dict(r) for r in conn.execute(sa.text("""
                SELECT action, created_at, detail FROM audit_events
                WHERE detail->>'lab_id'=CAST(:lab AS text) AND subject_id=:student
                  AND action IN ('network_connected','network_gap','network_return','network_locked',
                    'network_unlocked','lab_binding_released')
                ORDER BY id DESC OFFSET :offset LIMIT 100
            """), dict(lab=lab['id'], student=student_id, offset=offset)).mappings()]
        return dict(members=members, history=history, outage=outage)
