package local.hvostik.trial;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.os.Bundle;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Switch;
import android.widget.TextView;
import java.time.ZonedDateTime;

public final class MainActivity extends Activity {
    private LinearLayout body;
    private TextView result, preview;
    private Switch details, online;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        ScrollView root = new ScrollView(this);
        root.setBackgroundColor(Color.rgb(243, 242, 236));
        body = new LinearLayout(this);
        body.setOrientation(LinearLayout.VERTICAL);
        int pad = Math.round(20 * getResources().getDisplayMetrics().density);
        body.setPadding(pad, pad, pad, pad);
        root.setOnApplyWindowInsetsListener((view, inset) -> {
            body.setPadding(pad + inset.getSystemWindowInsetLeft(), pad + inset.getSystemWindowInsetTop(),
                pad + inset.getSystemWindowInsetRight(), pad + inset.getSystemWindowInsetBottom());
            return inset;
        });
        root.addView(body);
        text("Хвостик", 30);
        text("Проба виджета на вымышленном журнале. Интернет и разрешения не требуются.", 17);
        online = toggle("Имитировать связь", Trial.online);
        details = toggle("Подробности на виджете", Trial.details);
        preview = text("", 19);
        result = text("", 17);
        result.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        preview.setBackgroundColor(Color.rgb(215, 242, 92));
        online.setOnCheckedChangeListener((b, on) -> {
            Trial.online = on;
            Trial.checked = null;
            result.setText(on ? "Нужна новая проверка доступа" : "Нет связи");
            update();
        });
        details.setOnCheckedChangeListener((b, on) -> {
            Trial.details = on && !Trial.revoked;
            if (Trial.details) Trial.confirm(); else Trial.clear();
            result.setText("");
            update();
        });
        button("Ближайшее дело семьи", () -> select(""));
        button("Тоша · собака", () -> select("one"));
        button("Тоша · кот", () -> select("two"));
        button("Проверить и открыть", this::open);
        button("Выключить и очистить", () -> {
            Trial.clear();
            Trial.pet = "";
            result.setText("Сводка очищена");
            update();
        });
        button("Отозвать пробный доступ", () -> {
            Trial.revoked = true;
            Trial.clear();
            Trial.pet = "";
            result.setText("Доступ отозван");
            update();
        });
        text("Добавьте виджет «Хвостик · проба» на домашний экран. Система может задержать обновление текста.", 15);
        setContentView(root);
        update();
        if (state == null && NextWidget.OPEN.equals(getIntent().getAction())) open();
    }

    private TextView text(String value, int size) {
        TextView view = new TextView(this);
        view.setText(value);
        view.setTextColor(Color.rgb(31, 61, 47));
        view.setTextSize(size);
        view.setPadding(16, 20, 16, 20);
        body.addView(view);
        return view;
    }

    private Switch toggle(String label, boolean on) {
        Switch view = new Switch(this);
        view.setText(label);
        view.setChecked(on);
        view.setMinHeight(Math.round(52 * getResources().getDisplayMetrics().density));
        body.addView(view);
        return view;
    }

    private void button(String value, Runnable task) {
        Button view = new Button(this);
        view.setAllCaps(false);
        view.setText(value);
        view.setOnClickListener(v -> task.run());
        body.addView(view);
    }

    private void select(String id) {
        if (Trial.revoked) return;
        Trial.pet = id;
        Trial.confirm();
        result.setText(id.isEmpty() ? "Выбрана семья" : "one".equals(id) ? "Выбрана собака" : "Выбран кот");
        update();
    }

    private void open() {
        if (!Trial.confirm()) {
            result.setText(Trial.revoked ? "Доступ отозван" : "Нужна связь");
        } else {
            String name = Trial.nearestId().equals("one") ? "Тоша · собака" : "Тоша · кот";
            result.setText(name + "\n" + Trial.title() + " · " + Trial.due());
        }
        update();
    }

    private void update() {
        details.setEnabled(!Trial.revoked);
        details.setChecked(Trial.details);
        preview.setText(Trial.visible(ZonedDateTime.now()) ?
            "Тоша · " + Trial.title() + "\n" + Trial.due() : getString(R.string.neutral));
        NextWidget.refresh(this);
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (NextWidget.OPEN.equals(intent.getAction())) open();
    }

    @Override protected void onResume() {
        super.onResume();
        update();
    }
}
