package bodystream.app

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.LinearLayout
import android.widget.Switch
import android.widget.TextView
import kotlin.math.abs
import kotlin.math.sqrt

/** The few pieces the screen is made of. Light on black, with room for a fingertip. */
internal object Ui {
    const val TEXT = 0xFFF2F7F7.toInt()
    const val QUIET = 0xFFA3B8BA.toInt()
    const val ACCENT = 0xFF6FE0D2.toInt()
    const val RED = 0xFFFF7A6B.toInt()
    const val ON_COLOR = 0xFF06201E.toInt()
    const val LABEL = 0xFF1F4642.toInt()
    const val SURFACE = 0xFF1B2A2C.toInt()
    const val WARNING = 0xFF45210F.toInt()
    const val ON_WARNING = 0xFFFFD0B5.toInt()

    /** Between two things that belong together, and between two groups. */
    const val NEAR = 8
    const val FAR = 18
}

internal fun Context.dp(value: Int) = (value * resources.displayMetrics.density).toInt()

/** Shows the view only when there is something to say. */
internal fun TextView.say(words: String?) {
    if (text.toString() != words.orEmpty()) text = words
    show(!words.isNullOrEmpty())
}

internal fun View.show(visible: Boolean) {
    visibility = if (visible) View.VISIBLE else View.GONE
}

internal fun Context.label(size: Float, color: Int, bold: Boolean = false) = TextView(this).apply {
    setTextSize(TypedValue.COMPLEX_UNIT_SP, size)
    setTextColor(color)
    gravity = Gravity.CENTER
    if (bold) typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
}

private fun Context.pill(color: Int, radius: Int) = RippleDrawable(
    ColorStateList.valueOf(Color.argb(70, 255, 255, 255)),
    GradientDrawable().apply {
        setColor(color)
        cornerRadius = dp(radius).toFloat()
    },
    null,
)

/** The one thing to do next. */
internal fun Context.bigButton(onClick: () -> Unit) = label(17f, Ui.ON_COLOR, bold = true).apply {
    minHeight = dp(52)
    setPadding(dp(16), dp(8), dp(16), dp(8))
    isFocusable = true
    setOnClickListener { onClick() }
}

internal fun TextView.fill(color: Int) {
    if (tag == color) return
    tag = color
    background = context.pill(color, 26)
}

internal fun Context.card(color: Int, textColor: Int) = label(13f, textColor).apply {
    background = GradientDrawable().apply {
        setColor(color)
        cornerRadius = dp(18).toFloat()
    }
    setPadding(dp(14), dp(10), dp(14), dp(10))
}

/** A row to press, with a quieter second line if it needs one, and a switch if it is a setting. */
internal class Chip(context: Context, title: String, about: String? = null, private val switch: Boolean = false) :
    LinearLayout(context) {
    private val second = context.label(12f, Ui.QUIET).apply { gravity = Gravity.START }
    private val toggle = Switch(context).apply {
        thumbTintList = states(Ui.ACCENT, Ui.QUIET)
        trackTintList = states(0xFF2F6F68.toInt(), 0xFF3A4A4C.toInt())
        // The whole row is the button. The switch only shows the state.
        isClickable = false
        isFocusable = false
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    var isOn: Boolean
        get() = toggle.isChecked
        set(value) {
            toggle.isChecked = value
            if (switch) stateDescription = if (value) "On" else "Off"
        }

    init {
        gravity = Gravity.CENTER_VERTICAL
        minimumHeight = context.dp(52)
        background = context.pill(Ui.SURFACE, 26)
        setPadding(context.dp(18), context.dp(8), context.dp(14), context.dp(8))
        isFocusable = true
        val words = LinearLayout(context).apply {
            orientation = VERTICAL
            addView(context.label(15f, Ui.TEXT, bold = true).apply {
                text = title
                gravity = Gravity.START
            })
            addView(second)
        }
        addView(words, LayoutParams(0, WRAP_CONTENT, 1f))
        if (switch) addView(toggle)
        detail(about)
    }

    fun detail(words: String?) = second.say(words)

    private fun states(on: Int, off: Int) = ColorStateList(
        arrayOf(intArrayOf(android.R.attr.state_checked), intArrayOf()),
        intArrayOf(on, off),
    )
}

internal fun LinearLayout.put(view: View, gap: Int) = addView(
    view,
    LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = context.dp(gap) },
)

/** Shrinks a row near the top or bottom of a round screen, so that the edge doesn't cut it off. */
internal fun View.fitCircle(screen: View) {
    if (!isShown || width == 0 || !resources.configuration.isScreenRound) return
    val radius = screen.height / 2f
    val top = IntArray(2).also(screen::getLocationInWindow)[1]
    val parentTop = IntArray(2).also((parent as View)::getLocationInWindow)[1] - top
    // Its corners are round too, so only its middle half has to fit.
    val middle = abs(parentTop + this.top + height / 2f - radius) + height / 4f
    val room = 2 * sqrt((radius * radius - middle * middle).coerceAtLeast(0f)) - context.dp(6)
    val scale = (room / width).coerceIn(0.6f, 1f)
    if (scale != scaleX) {
        scaleX = scale
        scaleY = scale
    }
}
