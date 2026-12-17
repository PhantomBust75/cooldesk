package com.cooldesk.technician

import com.cooldesk.technician.data.StepRules
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class StepRulesTest {
    @Test
    fun `each tap leads to the next button`() {
        assertEquals(listOf(StepRules.ARRIVED), StepRules.nextAfter(StepRules.ON_THE_WAY))
        assertEquals(listOf(StepRules.WORK_STARTED), StepRules.nextAfter(StepRules.ARRIVED))
        assertEquals(listOf(StepRules.COMPLETED, StepRules.CANNOT_COMPLETE), StepRules.nextAfter(StepRules.WORK_STARTED))
        assertEquals(emptyList<String>(), StepRules.nextAfter(StepRules.COMPLETED))
        assertEquals(emptyList<String>(), StepRules.nextAfter(StepRules.CANNOT_COMPLETE))
    }

    @Test
    fun `undo brings back the button that was tapped`() {
        assertEquals(listOf(StepRules.ON_THE_WAY), StepRules.nextAfterUndo(StepRules.ON_THE_WAY))
        assertEquals(listOf(StepRules.ARRIVED), StepRules.nextAfterUndo(StepRules.ARRIVED))
        assertEquals(listOf(StepRules.WORK_STARTED), StepRules.nextAfterUndo(StepRules.WORK_STARTED))
    }

    @Test
    fun `only steps without money or an office hand-off can be undone`() {
        assertTrue(StepRules.canUndo(StepRules.ON_THE_WAY))
        assertTrue(StepRules.canUndo(StepRules.ARRIVED))
        assertTrue(StepRules.canUndo(StepRules.WORK_STARTED))
        assertFalse(StepRules.canUndo(StepRules.COMPLETED))
        assertFalse(StepRules.canUndo(StepRules.CANNOT_COMPLETE))
    }

    @Test
    fun `the rail position follows the buttons on offer`() {
        assertEquals(0, StepRules.railPosition(listOf(StepRules.ON_THE_WAY)))
        assertEquals(1, StepRules.railPosition(listOf(StepRules.ARRIVED)))
        assertEquals(2, StepRules.railPosition(listOf(StepRules.WORK_STARTED)))
        assertEquals(3, StepRules.railPosition(listOf(StepRules.COMPLETED, StepRules.CANNOT_COMPLETE)))
    }
}
