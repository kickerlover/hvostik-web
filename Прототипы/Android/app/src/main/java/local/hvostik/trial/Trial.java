package local.hvostik.trial;

import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.Locale;

// There is no persistence. A process restart leaves only the neutral widget on the next render.
final class Trial {
    static boolean online = true, revoked, details;
    static String pet = "";
    static ZonedDateTime checked;
    private static final Locale RU = Locale.forLanguageTag("ru");

    static boolean confirm() {
        checked = online && !revoked ? ZonedDateTime.now() : null;
        return checked != null;
    }

    static void clear() {
        details = false;
        checked = null;
    }

    static String nearestId() { return "one".equals(pet) ? "one" : "two"; }
    static String title() { return "one".equals(nearestId()) ? "Осмотр" : "Утренний приём"; }
    static String due() {
        if (checked == null) return "";
        boolean visit = "one".equals(nearestId());
        return checked.plusDays(visit ? 2 : 1).format(DateTimeFormatter.ofPattern("d MMMM", RU)) +
            (visit ? "" : " · 09:00");
    }

    static ZonedDateTime expiry() {
        ZonedDateTime limit = checked.plusMinutes(15);
        ZonedDateTime tomorrow = checked.toLocalDate().plusDays(1).atStartOfDay(checked.getZone());
        return limit.isBefore(tomorrow) ? limit : tomorrow;
    }

    static boolean visible(ZonedDateTime now) {
        return !revoked && online && details && checked != null &&
            now.getZone().equals(checked.getZone()) && !now.isBefore(checked) && now.isBefore(expiry());
    }

    private Trial() {}
}
