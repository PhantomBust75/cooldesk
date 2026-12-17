package com.cooldesk.technician.data

/**
 * The order of the buttons, mirrored from the server so the phone can move on with no signal.
 * The server still checks the order itself; when it disagrees, its answer wins on the next refresh.
 */
object StepRules {
    const val ON_THE_WAY = "on_the_way"
    const val ARRIVED = "arrived"
    const val WORK_STARTED = "work_started"
    const val COMPLETED = "completed"
    const val CANNOT_COMPLETE = "cannot_complete"

    /** Buttons to show after [step] has been tapped. */
    fun nextAfter(step: String): List<String> =
        when (step) {
            ON_THE_WAY -> listOf(ARRIVED)
            ARRIVED -> listOf(WORK_STARTED)
            WORK_STARTED -> listOf(COMPLETED, CANNOT_COMPLETE)
            else -> emptyList()
        }

    /** Buttons to show again after [step] is taken back. */
    fun nextAfterUndo(step: String): List<String> =
        when (step) {
            ON_THE_WAY, ARRIVED, WORK_STARTED -> listOf(step)
            else -> emptyList()
        }

    /** Only steps that record a fact (no money, no office hand-off) can be taken back. */
    fun canUndo(step: String): Boolean = step == ON_THE_WAY || step == ARRIVED || step == WORK_STARTED

    /** Position on the four-stop rail: 0 = not started ... 3 = ready to finish, 4 = done. */
    fun railPosition(nextSteps: List<String>): Int =
        when {
            nextSteps.contains(COMPLETED) -> 3
            nextSteps.contains(WORK_STARTED) -> 2
            nextSteps.contains(ARRIVED) -> 1
            nextSteps.contains(ON_THE_WAY) -> 0
            else -> 0
        }
}
