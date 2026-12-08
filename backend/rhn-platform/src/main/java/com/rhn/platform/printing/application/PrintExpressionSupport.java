package com.rhn.platform.printing.application;

import com.rhn.shared.time.BusinessTime;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.time.LocalDate;
import java.time.Period;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Declarative path resolution, whitelist formatting and visibility conditions for print templates. */
final class PrintExpressionSupport {
    private static final Pattern TOKEN = Pattern.compile("\\{\\{([A-Za-z0-9_.-]+)(?:\\|([A-Z0-9_]+))?}}");
    private static final DateTimeFormatter DATE_FMT = DateTimeFormatter.ofPattern("yyyy-MM-dd").withZone(BusinessTime.ZONE);
    private static final DateTimeFormatter DATETIME_FMT = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm").withZone(BusinessTime.ZONE);

    private PrintExpressionSupport() {}

    static List<TokenRef> extractTokens(String template) {
        if (template == null || template.isBlank()) return List.of();
        List<TokenRef> refs = new ArrayList<>();
        Matcher matcher = TOKEN.matcher(template);
        while (matcher.find()) {
            refs.add(new TokenRef(matcher.group(1), matcher.group(2)));
        }
        return refs;
    }

    static String renderTemplate(String template, Map<String, Object> primary, Map<String, Object> root, String fallback) {
        if (template == null || template.isBlank()) return fallback == null ? "" : fallback;
        Matcher matcher = TOKEN.matcher(template);
        StringBuffer buffer = new StringBuffer();
        while (matcher.find()) {
            String path = matcher.group(1);
            String format = matcher.group(2);
            Object raw = resolveScoped(primary, root, path);
            String formatted = formatValue(raw, format, primary, root, "");
            matcher.appendReplacement(buffer, Matcher.quoteReplacement(formatted));
        }
        matcher.appendTail(buffer);
        return buffer.toString();
    }

    static String formatValue(Object raw, String format, Map<String, Object> primary, Map<String, Object> root, String fallback) {
        if (format != null && !format.isBlank()) {
            return switch (format) {
                case "DATE" -> formatDate(raw, false, fallback);
                case "DATETIME" -> formatDate(raw, true, fallback);
                case "AMOUNT_2" -> formatAmount2(raw, fallback);
                case "AMOUNT_CN" -> formatAmountCn(raw, fallback);
                case "GENDER" -> formatGender(raw);
                case "UNIT_CN" -> raw == null ? "" : OutpatientDocumentPdfRenderer.formatUnit(raw.toString());
                case "AGE" -> formatAge(raw, primary, root);
                case "JOIN_DIAGNOSES" -> formatDiagnoses(raw, fallback);
                case "EMPTY_DASH" -> isBlankValue(raw) ? "-" : raw.toString();
                case "EMPTY_UNRECORDED" -> isBlankValue(raw) ? "未记录" : raw.toString();
                case "EMPTY_BLANK" -> isBlankValue(raw) ? "" : raw.toString();
                default -> raw == null ? fallback : raw.toString();
            };
        }
        if (raw == null) return fallback;
        if (raw instanceof BigDecimal decimal) return decimal.stripTrailingZeros().toPlainString();
        String str = raw.toString();
        return str.isBlank() ? fallback : str;
    }

    static Object resolveScoped(Map<String, Object> primary, Map<String, Object> root, String path) {
        Object found = resolvePath(primary, path);
        if (found != null) return found;
        return primary == root ? null : resolvePath(root, path);
    }

    static Object resolvePath(Object root, String path) {
        if (root == null || path == null || path.isBlank()) return null;
        Object current = root;
        for (String part : path.split("\\.")) {
            if (!(current instanceof Map<?, ?> values)) return null;
            current = values.get(part);
        }
        return current;
    }

    static boolean isVisible(Object visibleWhenObj, Map<String, Object> primary, Map<String, Object> root) {
        if (!(visibleWhenObj instanceof Map<?, ?> condition) || condition.isEmpty()) return true;
        Object pathObj = condition.get("path");
        Object opObj = condition.get("op");
        if (pathObj == null || opObj == null) return true;
        String op = opObj.toString().toUpperCase(Locale.ROOT);
        Object actual = resolveScoped(primary, root, pathObj.toString());
        Object expected = condition.get("value");
        return switch (op) {
            case "NOT_EMPTY" -> !isBlankValue(actual);
            case "EMPTY" -> isBlankValue(actual);
            case "EQ" -> equalsNormalized(actual, expected);
            case "NEQ" -> !equalsNormalized(actual, expected);
            case "IN" -> expected instanceof Collection<?> items && items.stream().anyMatch(item -> equalsNormalized(actual, item));
            default -> true;
        };
    }

    static boolean isBlankValue(Object value) {
        if (value == null) return true;
        if (value instanceof Collection<?> list) return list.isEmpty();
        if (value instanceof Map<?, ?> map) return map.isEmpty();
        return value.toString().isBlank();
    }

    private static boolean equalsNormalized(Object actual, Object expected) {
        if (actual == null && expected == null) return true;
        if (actual == null || expected == null) return false;
        return actual.toString().trim().equalsIgnoreCase(expected.toString().trim());
    }

    private static String formatDate(Object raw, boolean withTime, String fallback) {
        if (isBlankValue(raw)) return fallback;
        String text = raw.toString().trim();
        try {
            Instant instant = Instant.parse(text);
            return withTime ? DATETIME_FMT.format(instant) : DATE_FMT.format(instant);
        } catch (RuntimeException ignored) {
            if (!withTime && text.length() >= 10) return text.substring(0, 10);
            return text;
        }
    }

    private static String formatAmount2(Object raw, String fallback) {
        if (isBlankValue(raw)) return fallback;
        try {
            return new BigDecimal(raw.toString().trim()).setScale(2, RoundingMode.HALF_UP).toPlainString();
        } catch (RuntimeException ignored) {
            return raw.toString();
        }
    }

    private static String formatAmountCn(Object raw, String fallback) {
        if (isBlankValue(raw)) return fallback;
        try {
            BigDecimal amount = new BigDecimal(raw.toString().trim()).setScale(2, RoundingMode.HALF_UP);
            return toChineseCurrency(amount);
        } catch (RuntimeException ignored) {
            return raw.toString();
        }
    }

    static String toChineseCurrency(BigDecimal amount) {
        if (amount.signum() < 0) return "负" + toChineseCurrency(amount.abs());
        if (amount.compareTo(BigDecimal.ZERO) == 0) return "零元整";
        final String[] digits = {"零", "壹", "贰", "叁", "肆", "伍", "陆", "柒", "捌", "玖"};
        final String[] intUnits = {"", "拾", "佰", "仟"};
        final String[] sectionUnits = {"", "万", "亿", "兆"};
        long centsTotal = amount.movePointRight(2).longValueExact();
        long integerPart = centsTotal / 100;
        int jiao = (int) ((centsTotal / 10) % 10);
        int fen = (int) (centsTotal % 10);

        StringBuilder sb = new StringBuilder();
        if (integerPart > 0) {
            String intStr = Long.toString(integerPart);
            int groups = (intStr.length() + 3) / 4;
            boolean zeroPending = false;
            for (int g = 0; g < groups; g++) {
                int start = Math.max(0, intStr.length() - (groups - g) * 4);
                int end = intStr.length() - (groups - g - 1) * 4;
                String group = intStr.substring(start, end);
                boolean groupNonZero = false;
                for (int i = 0; i < group.length(); i++) {
                    int digit = group.charAt(i) - '0';
                    int unitIdx = group.length() - 1 - i;
                    if (digit == 0) {
                        zeroPending = true;
                    } else {
                        if (zeroPending) {
                            sb.append("零");
                            zeroPending = false;
                        }
                        sb.append(digits[digit]).append(intUnits[unitIdx]);
                        groupNonZero = true;
                    }
                }
                if (groupNonZero) {
                    sb.append(sectionUnits[groups - 1 - g]);
                    zeroPending = false;
                } else {
                    zeroPending = true;
                }
            }
            sb.append("元");
        }
        if (jiao == 0 && fen == 0) {
            sb.append("整");
        } else {
            if (integerPart > 0 && jiao == 0) sb.append("零");
            if (jiao > 0) sb.append(digits[jiao]).append("角");
            if (fen > 0) sb.append(digits[fen]).append("分");
        }
        return sb.toString();
    }

    private static String formatGender(Object raw) {
        if (raw == null) return "未记录";
        return switch (raw.toString().trim()) {
            case "1", "男" -> "男";
            case "2", "女" -> "女";
            case "0" -> "未知的性别";
            case "9" -> "未说明的性别";
            default -> raw.toString().isBlank() ? "未记录" : raw.toString();
        };
    }

    private static String formatAge(Object birthDateRaw, Map<String, Object> primary, Map<String, Object> root) {
        if (isBlankValue(birthDateRaw)) return "未记录";
        try {
            LocalDate birth = LocalDate.parse(birthDateRaw.toString().trim().substring(0, 10));
            Object refObj = resolveScoped(primary, root, "signedAt");
            if (refObj == null) refObj = resolveScoped(primary, root, "authoredAt");
            if (refObj == null) refObj = resolveScoped(primary, root, "issuedAt");
            LocalDate refDate = BusinessTime.today();
            if (refObj != null && !refObj.toString().isBlank()) {
                try {
                    refDate = Instant.parse(refObj.toString().trim()).atZone(BusinessTime.ZONE).toLocalDate();
                } catch (RuntimeException ignored) {
                    if (refObj.toString().length() >= 10) {
                        refDate = LocalDate.parse(refObj.toString().substring(0, 10));
                    }
                }
            }
            if (birth.isAfter(refDate)) return "未记录";
            Period p = Period.between(birth, refDate);
            if (p.getYears() > 0) return p.getYears() + "岁";
            if (p.getMonths() > 0) return p.getMonths() + "个月";
            return p.getDays() + "天";
        } catch (RuntimeException ignored) {
            return "未记录";
        }
    }

    private static String formatDiagnoses(Object raw, String fallback) {
        if (!(raw instanceof List<?> list) || list.isEmpty()) return fallback.isBlank() ? "未记录" : fallback;
        List<String> parts = new ArrayList<>();
        for (Object item : list) {
            if (!(item instanceof Map<?, ?> map)) continue;
            Object display = map.get("display");
            Object code = map.get("code");
            String text = display == null || display.toString().isBlank() ? "-" : display.toString();
            if (code != null && !code.toString().isBlank()) text += "（" + code + "）";
            parts.add(text);
        }
        return parts.isEmpty() ? (fallback.isBlank() ? "未记录" : fallback) : String.join("；", parts);
    }

    record TokenRef(String path, String format) {}
}
