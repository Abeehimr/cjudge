# cJudge Student Guide

**During the lab:** sign in → enter your lab → read a task → upload source → check acceptance and status → log out.

## 1. Sign in

1. Connect to the lab network; open the instructor's HTTPS address.
2. Enter your roll number and password, then click **Sign in**.
3. Confirm your name and roll number in the header.

For certificate warnings, ask the instructor to set up trust before entering credentials. Never share your password.

![Sign-in form with roll number and password fields](imgs/login.png)

## 2. Enter the assigned lab

1. Under **Assigned labs**, click your lab; check its start and deadline.
2. Click **Enter lab** after the start. Materials are hidden beforehand.
3. Keep the same computer/browser. Do not clear cookies or use a private window.

Archived labs are hidden and cannot be reopened from saved links. Ask admin if you need archived work.

**Sign in** identifies you; **Enter lab** binds your browser. Refresh preserves binding; losing it requires admin release.

![Assigned labs with start times, deadlines, and statuses](imgs/lab-list.png)

*These example labs have ended; choose the lab assigned by your instructor.*

![Lab entry with a lost browser-binding notice](imgs/lab-selected-before-enter.png)

*This example shows a lost browser binding: ask admin to release it before re-entry. An ended lab does not accept new uploads.*

## 3. Read the instructions

1. Check **Time remaining** and announcements on **Overview**. **Only you** means a private notice.
2. Download **Lab PDFs**; one PDF may cover several tasks.
3. Click a task; read its permitted languages, statement, resource limits, and any restricted identifiers. Use task links to switch tasks.

Watch for extensions/corrections. Use **Refresh lab** if information appears stale.

![Lab overview with PDFs, announcements, and task links](imgs/lab-overview.png)

*This example is an ended lab. During a running lab, also check the remaining time.*

## 4. Submit your program

1. Save source in your editor; upload neither an executable nor ZIP.
2. On the correct task, select a nonempty source file, maximum **64 KiB**, with a plain name. Use `.c` for C11 or `.cpp` for C++17; the task must allow that language.
3. Check **Selected: main.c**; click **Submit**.
4. Wait for **Accepted … at …** and a history row. Acceptance means saved, not passed.

Uploads must finish before the server deadline. Selecting a file is insufficient; submit early.

![Task statement, resource limits, and C source file selector](imgs/task.png)

*Uploads are disabled here because the lab has ended. During a running lab, choose your file before clicking **Submit**.*

## 5. Check your submissions

The task page shows its history. **Submissions** lists all tasks, newest first, with **Filter by task** and **Older submissions**/**Newer submissions**.

| Status | Meaning / action |
| --- | --- |
| Queued — yellow | Saved; waiting for a sandbox. |
| Judging — blue | Execution is in progress. |
| Passed — green | All cases passed. |
| Failed — red | One or more cases failed; check your program. |
| Compile error — red | Compilation failed; read feedback if the instructor enabled it. |
| Restricted source — red | Your source uses a listed identifier. Open the submission to see its name and line; edit and submit again. |
| Judging delayed — yellow | Grading needs attention; tell the instructor. This is not a failed program. |

Deleted submissions remain red with a reason and are excluded from marks. Source, submission marks, and testcase details stay hidden during the lab.

![Task submission history with passed and failed statuses](<imgs/submission history.png>)

If the instructor enables **Scoreboard**, open it from lab navigation. Standings rank total marks first, then the sum of submission times for positive-score tasks. Yellow means partial, blue judging, green solved, and darker green first to solve. **Provisional** means judging is unfinished. You can open only your own linked submissions; detailed evidence remains release-gated.

## 6. If uploading is blocked

| Situation | What to do |
| --- | --- |
| Cooldown | Wait **30 seconds** between accepted submissions, across all tasks. Check **Retry at**. |
| Three pending submissions | Wait for grading to finish before uploading another. |
| Acceptance not confirmed | Keep the page open and click **Retry upload** for the same file. It can recover an already accepted upload even after the deadline. |
| Submissions paused | Contact the instructor. Materials and previous submissions remain readable. |
| Browser binding lost / IP blocked | Ask admin to release the binding, then sign in and enter again. |
| Too many wrong passwords | Your account is locked for up to **5 minutes**, even for the right password. Wait for the time shown, or ask staff for a new password. |
| Login expired | Sign in again using the same browser. |
| Updates reconnecting | Check the lab network; use **Refresh lab** or **Refresh submissions**. |
| Lab ended | New uploads are closed. Ask the instructor about any extension. |

After a correction, read the updated statement. Keep unconfirmed uploads unchanged until resolved.


## 7. Finish

Confirm uploads in history; resolve unconfirmed uploads before closing. Click **Log out** on shared computers.

Reloading loses selected files and retry information. Check history for acceptance before selecting files again.
