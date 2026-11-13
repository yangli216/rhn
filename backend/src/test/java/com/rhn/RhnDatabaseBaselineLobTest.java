package com.rhn;

import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import java.sql.Connection;
import java.util.Arrays;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class RhnDatabaseBaselineLobTest {
    @Test
    void replaysTemplateSizedLobsPerTableAndLargerLobsWithTheirScriptHelpers() throws Exception {
        var source = new DriverManagerDataSource("jdbc:h2:mem:rhn-" + UUID.randomUUID(), "sa", "");
        // Keep the random database alive between the baseline's connections.
        try (Connection keepAlive = source.getConnection()) {
            var jdbc = new JdbcTemplate(source);
            var baseline = new RhnDatabaseBaseline(source);
            jdbc.execute("create table TPL (ID int primary key, CONTENT clob)");
            jdbc.execute("create table LARGE_ASSET (ID int primary key, CONTENT blob)");
            String template = "结果：'正常'\n".repeat(2_000);
            var asset = new byte[100_000];
            Arrays.fill(asset, (byte) 0xe7);
            jdbc.update("insert into TPL values (1, ?)", template);
            jdbc.update("insert into LARGE_ASSET values (1, ?)", asset);
            baseline.restoreOrCapture();

            jdbc.update("delete from TPL");
            baseline.restoreOrCapture();
            assertFalse(baseline.lastRestoreFull());
            assertEquals(template, jdbc.queryForObject("select CONTENT from TPL", String.class));

            jdbc.update("delete from LARGE_ASSET");
            baseline.restoreOrCapture();
            assertTrue(baseline.lastRestoreFull());
            assertArrayEquals(asset, jdbc.queryForObject("select CONTENT from LARGE_ASSET", byte[].class));
            assertEquals(template, jdbc.queryForObject("select CONTENT from TPL", String.class));
        }
    }
}
