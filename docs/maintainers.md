# Protecting main

This setup assumes a public repository owned by the personal account [@RIP-Skillan](https://github.com/RIP-Skillan). GitHub enforces the rule after a repository administrator imports and activates it. Committing JSON alone leaves the repository settings unchanged.

## Restrict approvals and change requests

In the public repository, go to **Settings → Moderation options → Code review limits** and enable **Limit to users explicitly granted read or higher access**. Keep the owner as the only account with explicit repository access. Outside contributors can fork the project, send pull requests and leave comments. Granting a collaborator access also lets them approve or request changes.

This [GitHub moderation setting](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/managing-repository-settings/managing-pull-request-reviews-in-your-repository) is separate from the branch ruleset. Review the access list whenever permissions change.

## Require pull requests and owner approval

1. Merge [.github/CODEOWNERS](../.github/CODEOWNERS) into `main` and confirm GitHub recognizes `@RIP-Skillan` as its only owner. GitHub reads ownership from the pull request’s **base branch**. Check this before granting other people write access.
2. Open [Settings → Rules → Rulesets](https://github.com/RIP-Skillan/TubeDrop/settings/rules). Check for overlapping rules before adding another. Choose **New ruleset → Import a ruleset** and upload [.github/main.ruleset.json](../.github/main.ruleset.json).
3. Verify that enforcement is **Active** and the branch target is exactly `main`. Check that the sole bypass entry is **Repository admin** with **For pull requests only**. Save the ruleset.
4. Check a contributor pull request against `main`. GitHub should request review from `@RIP-Skillan` and block merging until the owner approves and conversations are resolved. A new reviewable commit dismisses stale approvals.

For a new ruleset, a signed-in administrator can use the [GitHub CLI](https://cli.github.com/) instead of the import UI. Run the create command only once.

```sh
gh api --method POST repos/RIP-Skillan/TubeDrop/rulesets --input .github/main.ruleset.json
gh api repos/RIP-Skillan/TubeDrop/rules/branches/main
```

## What the rule does

- Contributors must use pull requests. The rule blocks direct pushes, force pushes and deletion of `main`.
- The wildcard in `CODEOWNERS` covers the project, the workflows and the ownership file itself. The owner’s approval is required for contributors’ code changes. Only explicit collaborators can approve or request changes once the moderation setting is enabled.
- GitHub prevents authors from approving their own pull requests. The administrator can merge through a pull request using the explicit bypass. This applies to **all repository administrators** and can be used on any pull request. Keep the owner as the only administrator. Revisit this exception before transferring the project to an organization.

See GitHub’s [ruleset instructions](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/creating-rulesets-for-a-repository), [code ownership guide](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners) and [review permissions](https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/reviewing-changes-in-pull-requests/about-pull-request-reviews).
