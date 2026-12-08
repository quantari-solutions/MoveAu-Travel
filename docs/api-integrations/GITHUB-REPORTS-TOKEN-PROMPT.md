# Prompt: a GitHub token for "Send report"

Copy everything in the box into an assistant that can see your browser (for example Claude in Chrome). It walks you through making the token and putting it straight into Render. The token never goes into a chat.

```text
Guide me, one step at a time, to create a GitHub token for my app MoveAU and store it on Render. I will do every click and every paste myself. Wait for me to say "done" after each step.

Rules:
- Never ask me to paste the token into this chat, and never read it, repeat it or type it anywhere yourself. I copy it from GitHub and paste it only into Render's Environment page.
- If anything looks different from these steps, tell me what you see and stop; don't guess.

Part 1, GitHub (fine-grained token):
1. Open https://github.com/settings/personal-access-tokens/new (GitHub, Settings, Developer settings, Personal access tokens, Fine-grained tokens, Generate new token).
2. Token name: MoveAU app reports. Description: Lets the MoveAU server file app problem reports as issues.
3. Resource owner: quantari-solutions (the organisation, not my personal account).
4. Expiration: 1 year (or the longest the organisation allows).
5. Repository access: Only select repositories, then choose quantari-solutions/MoveAu-Travel. No other repository.
6. Permissions, Repository permissions: Issues = Read and write. Leave everything else at No access. (GitHub adds Metadata = Read-only by itself; that is expected.) No organisation or account permissions.
7. Check the summary says: 1 repository, Issues read and write, Metadata read. Then Generate token.
8. If GitHub says the organisation must approve the token: open https://github.com/organizations/quantari-solutions/settings/personal-access-token-requests and approve the request for "MoveAU app reports".
9. Copy the token once with GitHub's copy button. Don't close the page until Part 2 is saved.

Part 2, Render:
10. Open https://dashboard.render.com and the web service named moveau-api.
11. Go to Environment, then Add Environment Variable (or Edit).
12. Key: GITHUB_REPORTS_TOKEN. Value: paste the token. Make sure there are no spaces before or after it.
13. Choose Save, rebuild and deploy (if it only offers Save, save and then use Manual Deploy, Deploy latest commit).
14. Wait until the deploy says Live (about 2 minutes).

Part 3, check:
15. On the phone, open MoveAU, Profile, Report a problem, type "Test report, please close" and tap Send report.
16. It should say "Sent. Thank you. It is GitHub issue #…". If it says "The developer can read it in the server log", the token was not picked up: check the key name is exactly GITHUB_REPORTS_TOKEN and that the deploy finished.
17. Close the test issue on https://github.com/quantari-solutions/MoveAu-Travel/issues.

Finally, remind me to put a calendar reminder a week before the token expires, to make a new one the same way.
```

## Notes

- The token can only read and write issues on `quantari-solutions/MoveAu-Travel`. It can't change code, releases or settings.
- The repository is public, so reports become public issues. The app says so next to the button, and reports never include location, saved places or food preferences.
- When the token expires or is removed, reports go back to the Render log only (search it for `app-report`); nothing breaks in the app.
- What a report contains and how it is sent: [Navigation and reports](../mobile/NAVIGATION-AND-REPORTS.md#send-report).
