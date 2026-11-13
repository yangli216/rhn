package com.rhn.ai.application;

import com.rhn.ai.infrastructure.ModelCallStore;
import com.rhn.shared.context.ExecutionContext;
import com.rhn.shared.context.ExecutionContextProvider;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class ModelCallRecorderTest {
    @Test
    void capturesScopeAtDispatchAndOnlyFinishesOnceEvenFromAnotherThread() throws Exception {
        var contexts = mock(ExecutionContextProvider.class);
        var store = mock(ModelCallStore.class);
        when(contexts.requireCurrent()).thenReturn(new ExecutionContext(7L, 5L, "doctor", "test", Set.of(),
                13L, 17L, "ASSIGNED", Set.of(13L), Set.of(17L)));
        var attempt = new ModelCallRecorder(contexts, store).begin("PLAN", "OPENAI_COMPATIBLE", "model");
        attempt.usage(2L, null, null);
        attempt.usage(null, 0L, null);
        attempt.usage(11L, -1L, null);
        var callback = Thread.startVirtualThread(() -> {
            attempt.firstVisible();
            attempt.finish("TIMEOUT");
        });
        callback.join();
        attempt.finish("SUCCESS");

        var fact = ArgumentCaptor.forClass(ModelCallRecorder.Fact.class);
        verify(store).append(fact.capture());
        verify(contexts).requireCurrent();
        var actual = fact.getValue();
        assertEquals(7L, actual.tenantId());
        assertEquals(13L, actual.organizationId());
        assertEquals(11L, actual.inputTokens());
        assertEquals(0L, actual.outputTokens());
        assertNull(actual.totalTokens());
        assertEquals("TIMEOUT", actual.outcome());
        assertTrue(actual.firstVisibleMs() <= actual.durationMs());
    }

    @Test
    void persistenceFailureDoesNotChangeCallOutcomeAndUnknownTenantIsNeverAssigned() {
        var contexts = mock(ExecutionContextProvider.class);
        var store = mock(ModelCallStore.class);
        when(contexts.requireCurrent()).thenReturn(new ExecutionContext(7L, null, "system", "test", Set.of()))
                .thenThrow(new IllegalStateException());
        doThrow(new IllegalStateException()).when(store).append(any());
        var recorder = new ModelCallRecorder(contexts, store);
        assertDoesNotThrow(() -> recorder.begin("TRIAGE", "backend", "mock").finish("FAILED"));
        assertDoesNotThrow(() -> recorder.begin("TRIAGE", "backend", "mock").finish("FAILED"));
        var fact = ArgumentCaptor.forClass(ModelCallRecorder.Fact.class);
        verify(store).append(fact.capture());
        assertNull(fact.getValue().organizationId());
    }
}
