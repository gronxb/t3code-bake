const page = {
  position: "absolute",
  inset: 0,
  alignItems: "center",
  justifyContent: "center",
  backgroundColor: "#ffffff",
} as const;

export default function App() {
  return (
    <view style={page}>
      <text style={{ fontSize: 20, color: "#111111" }}>The Android shell works.</text>
    </view>
  );
}
