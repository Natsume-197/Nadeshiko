# Pre-registration

Written before any replicate run. No scores have been collected.

## Rule

Compare adjacent instruction sets in order: the larger set against the next smaller set. The sets are ordered full, then domain-only, then minimal. Compare full against domain-only, then domain-only against minimal.

Drop the larger set unless its median total score beats the smaller set by at least 2 points and no probe item regresses.

- The score is the rubric total, 0 to 10, from the probe for that task.
- The median is taken across replicates of one set.
- A probe regression is a rubric item that passes on the smaller set and fails on the larger set, judged on the item's pass rate across replicates. A lower pass rate on the larger set is a regression.
- A tie, a gain under 2 points, or any regression keeps the smaller set.
- Apply the same rule to each adjacent pair. Do not compare the largest set directly to the smallest.

If the replicates are not run, the smaller set stands. This file does not record outcomes.
