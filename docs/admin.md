# Admin guide

Sign in as `admin`. The menu has **Labs**, **Students**, **TAs**, **Task Library** and **Isolates**.

## Run a lab

1. **Add students.** In **Students**, add one, or import a CSV with `roll_number,name` headers (up to 1,000 rows).
2. **Hand out passwords.** Select students, then print or download their credentials.
3. **Create tasks.** See [Tasks](#tasks). A task must be published before a lab can use it.
4. **Create the lab.** **Labs → Create lab.**
5. **Add tasks** on the lab's **Tasks** tab, and set the maximum marks.
6. **Add a PDF** on **Overview**, unless every task has a written statement.
7. **Enroll students** on the **Students** tab.
8. **Schedule** the lab, or use **Start now**.
9. **Release results** after it ends.

Tasks cannot be added, and students cannot be removed, after the lab starts. You can still enroll late students.

A student can be in only one lab whose results are not yet released.

## Tasks

1. **Task Library → Create draft.**
2. Set the title, statement, scoring, limits and permitted languages.
3. Add test cases: paste them, upload a ZIP of `1.in`, `1.out`, `2.in`, …, or generate them from a generator and a reference solution.
4. **Review draft**, then **Publish reviewed draft**.

Publishing creates a fixed revision. To change a task, edit the draft, publish again, and switch the lab to the new revision. After a lab starts, switching rejudges everyone and needs a reason.

Before using a published task, try it with **Test this revision**: upload one solution or a ZIP of several. See [Writing tasks](task-authoring.md).

## During a lab

On **Overview**:

- **Post announcement**: tell everyone something
- **Extend lab**: give everyone more time
- **Stop now**: end the lab early
- **Blocked student IPs**: block a computer, one address per line
- **Early results feedback**: show partial marks before release

On **Students**:

- **Freeze**: stop one student submitting
- **Cancel**: remove one student's marks (reversible)
- **Release browser**: let a student change computer, then give them the new password
- **Unlock access**: let a student back in after an IP change

On **Scoreboard**, **Visible to participants** shows live standings to students.

**Require original client IP** (lab settings) locks a student out if their address changes. Set it before the lab starts, and check that two computers show different addresses.

Network warnings show gaps in contact. They do not prove cheating and do not change marks.

## After a lab

1. Wait until nothing is queued or delayed.
2. **Release results.** Students then see their source, marks and failed test cases. **Hiding later cannot undo what they saw.** Releasing also blocks reopening the lab.
3. **Download final CSV.**
4. **Archive lab.** Edits are locked and students no longer see it.
5. **Generate lab ZIP** and **Download lab ZIP** to keep the evidence.
6. Optional: **Permanently delete lab.** You need a downloaded ZIP and must type the lab title.

## Fix marks

Open a submission to delete or restore it (with a reason), or to rejudge it. A student's mark for a task is their best submission that is not deleted.

## TAs

1. Create the account in **TAs**.
2. Assign it on the lab's **TAs** tab.
3. To have TAs give marks, set a **TA maximum** on the task. Marking opens after results are first released.

Give TAs the [TA guide](ta.md).
